# Gap 6 · Animation

## Integration record

Base `1d1d51619330e31e879926472e38d7889c2f0826` contains the five remote Gap heads, including the two integration merges. Six isolated workstreams covered the [foundation audit](gap6-foundation.md), [source review](gap6-sources.md), transform benchmarks, data contract, motion interchange and facial performance. The integration owner handles editor changes. Use `git log -1 --format=%H -- docs/gap6.md` for the enclosing milestone.

### Playback baseline and first changes

* An object track previously paid for normalization, sorting and a linear search at every scrub. The viewport now keeps a validated snapshot per track identity and binary searches it. Key edits and project loads replace tracks. Callers that mutate input in place must explicitly compile again. Bone sampling remains unchanged. No changes to project format, rest transforms or export baking.
* `node scripts/gap6-baseline.mjs` on Node 22.24.0 Linux x64 compared 65 keys at 257 times, median of seven sweeps after three warmups. Public sampling, compiled sampling and Three r180 interpolants took 9.94, 0.49 and 0.21 ms linear and 9.60, 0.78 and 0.07 ms stepped. Compiled results matched the public API exactly. Three differed by at most 1.15e-7 per translation or scale component and 7.89e-8 radians, within 1e-6. Retain Sculta's sampler for editable Bézier easing and independent snapshots. Three reuses output buffers. These timings exclude setup, rendering and device costs.
* Chromium with simulated touch ran `python tests/motion-touch.py` before and after the change. Editing, undo, clip library, transfer, blend and project reopen passed. `blender -b --python-exit-code 1 -P tests/motion-blender.py` on Blender 4.3.2 measured elbow angles [0,45,90] degrees on the source and [0,0,0,90] on edited and retargeted exports within 0.02 degrees. Chromium also passed cubic tangents and exact GLB data, strip masks and rebaking, facial clip copy and project restore via `tests/cubic-motion-touch.py`, `tests/strip-composer-touch.py` and `tests/morph-touch.py`.
* G6.03 is partial. The standalone v1 document specifies seconds, scalar-last rotations, parent-local TRS, optional meters per unit, bind and rest, scoped IDs and signed morph keys. Legacy input is a normalized array of object tracks. The editor still uses existing projects. Resolve channel ownership before enabling new document playback. Preserve existing mixer, object, rig, constraint, corrective, morph, secondary and render paths while adding graph evaluation and export sampling.
* Original hinge fixture with Three BVHLoader and Sculta rig sampling verifies three keys and one intermediate world pose within 1e-6 units. The adapter is fixture-specific. The voice fixture tests the existing amplitude guide with a synthetic burst, blink, grin and elbow corrective using stubbed audio and DOM. Both are baseline tests only. BVH editor import, speech alignment and visual performance remain open.
* Target phone, emulator, live relay and Studio verification are open. No external data or new runtime dependency was added.

### Verification checkpoint · 1/30

G6.01 covers the merged inventory and desktop baseline above. G6.02 remains in progress. Next compare identical skeletal clips against the pinned alternatives, including memory, setup, continuity, repeat boundaries and masked blending. The new format still needs editor integration and explicit rejection of unsupported channels.

* `npm run check` passed 1,327/1,327 without skips on the sampler change. The concurrent workstreams added suites after test discovery. `node --test tests/{gap6-*,animation-document,animation-sampler}.test.mjs` passed 10/10 on integration, including two overlapping sampler tests and a v3 to v5 project round trip through the v1 object-track document. Run the expanded suite together next.
* Offline Gradle 8.9 `:app:testDebugUnitTest :app:assembleDebug` passed eight JVM tests. SDK 35 apksigner, zipalign, aapt and byte comparisons verified the debug signature, alignment, launcher and 368 assets. Debug package dev.sculta.mobile version 7 SHA-256 `bb47a5fcf604ecc9c26e24633e2e7e17b0ad4a68b5de8e1b1a28c1c58353bf7c`. Existing WASM used in Chromium. No fresh Rust regression, release, device or Studio run in this checkpoint.

## Original brief

## 1. Mission and branch rules
Act as lead animation engineer, computational geometry specialist, technical animator, mobile performance engineer and QA lead. Build a production-quality animation system for Sculta Android, suitable for realistic humans, stylized characters, horror creatures, animals, mechanical rigs and Roblox assets.

Repository: https://github.com/yushbush343-create/sculta-android

Work exclusively on the existing `gap6` branch. The owner reports that Gaps 1–5 are completed and merged into this foundation. Verify the current remote head, ancestry, roadmap and actual implementations before changing anything. Do not recreate the branch, restart completed gaps, force-push, or modify other branches. Preserve existing projects, modeling, sculpting, character creation, materials, rigging, deformation and export functionality. Read all relevant roadmap and architecture documents. Create or update `docs/gap6.md` with the following requirements and acceptance gates; reconcile any existing roadmap without silently deleting requirements.

## 2. Original requirements (all mandatory)
- [ ] 🔴 Full animation graph editor.
- [ ] 🔴 Advanced nonlinear animation editing.
- [ ] 🔴 Motion capture import and cleanup.
- [ ] 🔴 Procedural character animation.
- [ ] 🔴 Production-quality automatic lip synchronization.
- [ ] 🟠 Animation blending and transitions.
- [ ] 🟠 Facial expression animation.
- [ ] 🟠 Root motion and foot locking.
- [ ] 🟠 Camera animation and cinematic sequencing.
- [ ] 🟠 Animation interchange between different skeletons.

## 3. Proposed 30-phase roadmap
Do not count a phase complete until its implementation, integration and acceptance evidence are recorded. Reuse existing functionality where it passes the gates.

### A — Foundation and animation graph
- [x] ~~G6.01 Audit merged foundation: inventory existing timeline, clips, skeletons, morphs, followers, constraints, import/export, MCP and tests; reproduce baseline workflows and performance.~~
- [ ] G6.02 Research and benchmark mature open-source alternatives; document licenses, pinned revisions, quality and integration costs. Select foundations with evidence.
- [ ] G6.03 Unified animation data contract: stable object/bone IDs, bind/rest transforms, units, time in seconds, quaternion conventions, morph channels, versioned serialization and backward compatibility. Round-trip legacy and new projects.
- [ ] G6.04 Typed animation graph runtime: clips, parameters, blend nodes, masks, state machines, transitions and validation. Reject cycles where unsupported; deterministic evaluation and bounded resource use.
- [ ] G6.05 Touch-friendly visual graph editor: nodes, sockets, connections, zoom/pan, selection, groups, undo/redo, live preview and actionable errors. Verify actual graph edits change playback.
- [ ] G6.06 Graph state machines and blend spaces: 1D/2D blending, transition conditions, exit times, interruption, additive layers and synchronization. Test boundary conditions and transitions without discontinuities.

### B — Nonlinear editing
- [ ] G6.07 Multitrack NLA timeline: clips, layers, tracks, grouping, selection, trimming, splitting, duplication, snapping and markers. Verify edits survive save/reopen.
- [ ] G6.08 Time remapping: speed, reverse, loops, ping-pong, holds and editable timing curves; preserve source clips and events.
- [ ] G6.09 Advanced curve editor and dope sheet: stepped, linear, cubic and Bezier interpolation, tangent handles, quaternion continuity, key reduction and multi-key editing.
- [ ] G6.10 Layer blending: override/additive, bone masks, per-channel weights, crossfades and synchronized locomotion. Verify no double transforms or unintended facial changes.
- [ ] G6.11 Animation library: reusable poses, clips, actions, metadata, thumbnails, search, presets, versioned import/export and nondestructive editing.
- [ ] G6.12 Timeline/graph integration: deterministic scrubbing, playback, events, undo/redo, autosave, recovery and offline operation; verify long timelines and repeated edits.

### C — Motion capture and interchange
- [ ] G6.13 Import BVH and supported FBX/glTF/GLB animation; investigate C3D and other useful formats. Validate axes, units, frame rates, hierarchy and malformed files; clearly report unsupported features.
- [ ] G6.14 Mocap cleanup: noise filtering, spike removal, gap interpolation, resampling and key reduction; quantify motion error against reference data.
- [ ] G6.15 Skeleton mapping and retargeting: semantic bone maps, rest-pose alignment, scale compensation, twist distribution, missing bones and user overrides. Test differing proportions and hierarchies.
- [ ] G6.16 Root motion extraction, in-place conversion, trajectory editing and loop closure; prevent double root movement.
- [ ] G6.17 Foot contact detection and locking: IK targets, pelvis compensation, contact transitions, slope/stair fixtures and measurable foot sliding.
- [ ] G6.18 Motion interchange round trips: preserve timing, bone motion and supported morphs through external formats and Sculta projects. Compare sampled world-space transforms and deformation, not just file existence.

### D — Procedural animation
- [ ] G6.19 Procedural locomotion: idle, walk, run, turn, acceleration and stopping; speed/stride adaptation and planted feet.
- [ ] G6.20 Creature animation: quadrupeds, multi-legged creatures, tails, wings and nonstandard limbs; configurable gait and phase offsets.
- [ ] G6.21 Procedural pose controls: look-at, aim, reach, balance, terrain adaptation and constraint-aware IK; integrate existing Gap 5 solvers rather than duplicating them.
- [ ] G6.22 Secondary motion: spring bones, hair, cloth and accessories using existing Gap 3/5 systems; stable time stepping, collision limits and deterministic baking where supported.
- [ ] G6.23 Motion synthesis and reusable behavior graphs: parameter-driven locomotion, gestures, reactions, seeded variation and optional motion matching where benchmarks justify it.

### E — Facial animation and lip sync
- [ ] G6.24 Facial expression editor: existing facial bones/morphs, expression mixing, gaze, blinking, jaw, brows, cheeks and asymmetric controls; avoid conflicts with body correctives.
- [ ] G6.25 Automatic lip sync: audio import, phoneme/viseme timing, coarticulation, silence, jaw/lip/tongue mapping and editable curves. Benchmark against aligned speech; do not substitute amplitude-only mouth opening for production lip sync.
- [ ] G6.26 Facial performance integration: emotion layers, speech plus expression blending, manual correction, audio scrubbing and synchronization; validate close-up renders and supported export paths.

### F — Cinematics, integration and production validation
- [ ] G6.27 Camera animation and cinematic sequencing: camera paths, cuts, shot tracks, focal length, focus, easing, framing, audio timing and preview/render integration.
- [ ] G6.28 Android optimization: animation LOD, culling, cache budgets, worker/off-thread processing where supported, adaptive previews, cancellation and thermal/memory testing.
- [ ] G6.29 Editor, MCP and Roblox integration: validated tool schemas, approval controls, project persistence, baked animation export, target-specific preflight and actual Studio import checks.
- [ ] G6.30 Production benchmarks and final regression: realistic human, stylized humanoid, horror creature, quadruped, mechanical rig, speech performance and cinematic sequence. Build APK, verify on target phone and Roblox Studio; record blockers separately.

## 4. Open-source foundation strategy
Research, compare, borrow, combine, improve, optimize and validate. Do not merely copy UI or claim parity from importing a library. Prefer mature tested algorithms over repeated weak custom patches. After two materially different unsuccessful repair approaches, investigate stronger alternatives and document the decision. No mandatory Rust translation: use JS/TS, C/C++, Rust, WASM, Python offline tooling, Android native code or other suitable technology based on measured costs. Keep essential workflows offline where feasible; do not require paid services.

Research candidates (not preapproved dependencies; verify current availability, maintenance, licensing and actual capabilities):

| Source | Investigate |
|---|---|
| https://github.com/blender/blender | NLA, actions, curves, constraints, retargeting, camera sequencing |
| https://github.com/godotengine/godot | AnimationTree, state machines, blend spaces, IK integration |
| https://github.com/guillaumeblanc/ozz-animation | Skeletal animation sampling, blending, compression |
| https://github.com/mrdoob/three.js | Existing runtime compatibility, mixers, clips, tracks |
| https://github.com/assimp/assimp | Animation interchange and import validation |
| https://github.com/ufbx/ufbx | FBX parsing and animation evaluation |
| https://github.com/stack-of-tasks/pinocchio | Articulated kinematics and constraints |
| https://github.com/DanielSWolf/rhubarb-lip-sync | Offline speech-to-mouth cue baseline |
| https://github.com/ggml-org/whisper.cpp | Local speech recognition/timing support; not a complete phoneme aligner |
| https://github.com/MontrealCorpusTools/Montreal-Forced-Aligner | Transcript-based phoneme alignment and offline authoring |
| https://github.com/KhronosGroup/glTF | Interchange specifications and conformance |
| https://github.com/KhronosGroup/glTF-Validator | Export validation |

Evaluate alternatives on identical fixtures and compare visual quality, accuracy, latency, memory, binary size, offline support and maintenance. Record code, asset, model-weight and dataset licenses separately, attribution, exact revisions, modifications and redistribution obligations. Do not assume all assets in a code repository share its license. Ensure exported user assets are not subjected to unintended third-party restrictions. No unlicensed mocap datasets or proprietary assets.

## 5. Integration contracts
Inspect existing implementations before selecting module paths. Reuse the merged Gap 3 character and follower systems, Gap 4 materials and Gap 5 skeleton, skinning, constraints and rig tools. Keep one authoritative skeleton and animation evaluation pipeline. Define evaluation order for graph/NLA, root motion, IK, corrective/follower bones, morphs, secondary motion and rendering; ensure export baking reproduces the supported result. Preserve UVs, material assignments, vertex IDs, bind matrices, normalized skin weights and legacy animation. Never silently discard unsupported tracks or change rest pose. Version migrations and test old projects. Coordinate shared editor, MCP and exporter changes through one integration owner.

## 6. Multi-agent execution
If using Antigravity Orchestrator, assign three agents: A owns graph/NLA/timeline; B owns mocap, retargeting, locomotion and procedural motion; C owns facial/lip sync, cinematics and validation fixtures. Establish shared interfaces first, use isolated local worktrees, and avoid simultaneous edits to shared files. The orchestrator owns integration, regression and milestone commits to gap6. No agent may push conflicting work or change other remote branches. Complete dependent phases in order; independent phases may run concurrently. If using one agent, follow the same ownership boundaries sequentially.

## 7. Production acceptance and benchmarks
Use deterministic, licensed fixtures and retain before/after renders and videos. Include walk/run/turn, deep bends, mixed facial speech, different skeleton proportions, creature gait, planted feet, camera cuts and combined textured rig scenes. Compare against mature reference implementations where feasible. Measure sampled transform errors, quaternion continuity, loop closure, foot drift relative to body size, joint penetration, lip-sync timing against labeled phonemes, frame time, memory, load time and export fidelity. Establish numerical tolerances from baseline/reference evidence before implementation; never loosen them just to pass. Inspect real rendered motion at normal speed and slow motion. For lip sync test silence, rapid speech, plosives, vowels, multiple speakers and noisy audio; report supported languages and limitations. Include manual correction and offline fallback. No claim of production quality solely from unit tests.

## 8. Android and Roblox
Target Tecno Spark 10 Pro, Android 13, Helio G88, Mali-G52 MC2, 8 GB RAM. Provide adaptive quality and bounded caches; target responsive editing and 30 FPS on representative mobile scenes, with 60 FPS where feasible. Record actual frame-time percentiles, memory and thermal behavior; distinguish desktop/emulator from physical device. Preserve full-quality export regardless of preview LOD. Verify current official Roblox requirements for skeletal clips, facial animation, influences, naming, scale and import formats. Bake unsupported runtime graphs, constraints and procedural motion into supported tracks. Preserve editable source project separately. Test real Roblox Studio import and playback, not just a parser. Do not claim support for arbitrary camera, morph or audio tracks in Roblox; document conversion limits.

## 9. Testing and continuous development
For every milestone: inspect baseline, write failing tests for new behavior, implement, run focused tests and full regression, inspect visual output, benchmark, document and commit. Cover malformed files, invalid graphs, missing bones, zero-duration clips, cancellation, long sequences, save/reopen, undo/redo, mobile touch and export. Use existing repository commands (verify package scripts), and report Node, WASM, Chromium, Blender/reference, APK, emulator, physical phone and Studio separately. Never invent passing counts or weaken tests. Update docs/gap6.md on every milestone commit, crossing out only genuinely completed phases and recording exact evidence, limitations, source provenance and commit. Push verified milestones only to gap6, check remote head, and continue until finished. Do not stop after a single commit or phase. If external access is blocked, document it, keep affected gates open, and continue independent work; do not schedule background tasks or fabricate results.

## 10. Definition of done
All ten original requirements and all 30 phases have implementation and acceptance evidence; merged Gaps 1–5 remain functional; complete character-to-animation-to-Roblox workflow works; legacy projects reopen; actual visual benchmarks are reviewed; physical Android and Studio checks are recorded. Any unverified gate remains explicitly open. Deliver a final report with commits, tests, artifacts, measured performance, known limitations and remaining blockers. Begin by inspecting the existing gap6 branch and its merged foundation.
