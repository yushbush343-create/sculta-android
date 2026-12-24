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

### Graph and motion integration · 2/30

* G6.02 foundation decision follows the [source audit](gap6-sources.md), [matched 64-joint benchmark](gap6-benchmark.md) and [pinned native ozz experiment](gap6-ozz.md). On paired desktop runs Three.js used 0.72–0.73 MiB additional retained memory per prepared fixture and 6.20–6.35 ms per masked sweep. Sculta used 2.78 MiB and 41.68–42.76 ms. Maximum matrix element discrepancy was 1.93e-6. Use the shipped Three.js interpolants for graph source tracks, normalize rotations during blending and preserve Sculta authored keys. The default ozz encoding missed the JS accuracy target at 0.00135747 across 65,792 comparisons. Native sampling timing omits blending, hierarchy and the bridge. Keep ozz out of the APK. These measurements cover the foundation choice only.
* G6.03–06 remain partial. The Animate workspace offers a scrollable node board, port links via input selectors, grouped dragging, zoom, 32-step draft history, output preview curve, blend, additive and timed transitions. Two-state controllers accept trigger, exit, return and fade times. General conditions, masks and blend spaces are runtime APIs. The UI previews one channel and bakes for timeline playback. Source clips stay editable. Unsupported cubic inputs fail explicitly. The bake uses a global clock, 30 Hz target and linear output. Discrete steps may soften. Draft persistence currently relies on stable imported clip order. Undo graph affects the draft, not a baked copy. The clip budget excludes mesh and texture data.
* G6.13–18 remain partial. Single-root BVH import converts chosen up axis and units into an animated joint-marker GLB. Markers are real exported meshes. This does not bind the motion to a character. Open as a standalone scene. Linear TRS cleanup offers resampling, position spike removal, smoothing and in-place XZ root extraction. Uniform intervals fixed a short final interval that shifted the hinge's midpoint by 0.05833 units. [Desktop FBX conversion](gap6-fbx.md) retained the bound Mira fixture over 108 sampled transforms with maximum translation error 4.13e-7. See the format restrictions before use.
* G6.25–26 remain partial. [Offline speech workflow](gap6-speech.md) produced 16 cues and 34 editable keys from synthetic speech. A fitted face accepts Rhubarb JSON through a file or pasted text. Four mouth channels approximate A–H/X. No on-phone recognition, aligned-corpus timing claim, independent tongue articulation or restored audio.
* Chromium at 390×844 with simulated touch passed `python tests/gap6-graph-touch.py`, including invalid machine timing, undo/redo, cleanup, bake, project reopen and GLB export. `blender -b --python-exit-code 1 -P tests/gap6-graph-blender.py` matched all three joints at three frames in three clips within 1e-5 scene units. Root maximum X was 3, 1 and 2.5 for original, in-place and quarter mix. `python tests/acting-touch.py` passed fitted face, closure, vowel and silence after reopen. The isolated project loader now initializes the object sampler cache before applying saved keys.
* The first integrated `npm run check` passed 1,356/1,356 with zero skips. After machine, BVH and timing changes the focused animation run passed 67/67. Gradle 8.9 offline debug and release builds and eight JVM tests passed. Debug signing, both alignments, launchers and 377 packaged assets per build verified. SHA-256 debug `b752b2c9e2cd25886c0c1e58d1278637b370f9df7768479240755193f521d518`, unsigned release `4b36e45640126da26b76fb95bfe82540d8b50ee2e0f330de883007b5f5019575`. No device, emulator, Studio or fresh Rust test in this run.

### Six-agent pass · 6/30

Six Sonnet workstreams built on `b9555a4` in separate worktrees; the integrator merged them. Per-phase detail and limits are in the notes: [graph](gap6-graph.md), [timeline](gap6-nla.md), [motion capture](gap6-mocap.md), [procedural](gap6-procedural.md), [face](gap6-face.md), [cinematics](gap6-cinema.md). All evidence is desktop Node 22 and Chromium at 390×844 with simulated touch.

| Phase | State | Main open items |
|---|---|---|
| G6.03 | Partial | The editor never loads or saves the v1 document; morph keys are refused by its round trip. |
| G6.04, G6.05 | Complete on desktop | Runtime evaluates by 30 Hz bake. No pinch zoom or box select. |
| G6.06 | Partial | Blend-space parameters fixed per bake; quaternion flips near 180°. |
| G6.07, G6.11 | Complete on desktop | |
| G6.08 | Partial | Ease handles edit only the first curve segment; retyping points drops eases. |
| G6.09, G6.10 | Partial | Bézier drag and crossfade not browser-tested; no foot-phase sync. |
| G6.12 | Partial | Graph-baked clip as timeline source untested; events fire only while the panel is open. |
| G6.13–18 | Partial | FBX/C3D not imported on device; no twist distribution; no toe locking; morphed export unchecked. |
| G6.19, G6.20 | Built, not accepted | Rendered motion was only inspected as stills, not at normal and slow speed. |
| G6.21–23 | Partial | No scene-geometry terrain, cloth, behaviour-graph editor or project-stored settings. |
| G6.24–26 | Partial | No tongue or teeth shapes; no aligned-speech benchmark, so no accuracy claim. |
| G6.27–29 | Partial | Camera audio is not saved or rendered; LOD measured on desktop only; no Studio import. |
| G6.30 | Open | No benchmark scenes, phone or Studio run. |

The procedural workstream revised some of its own new assertions after first failures (rest sample time, planted-foot check limited to walking, heading wrap) and added a hip-drop limit; numeric tolerances were unchanged.

Integration fixes: the WebView now answers `<input type=file>` (motion, cue and library pickers did nothing on Android; not yet compiled or tried on a device), a CSP-blocked inline style moved to `styles.css`, and one graph browser test waits after a touch drag before tapping.

Results on the merged tree: `npm run check` 1430/1430, zero skips. The 13 animation browser tests in `tests/` (graph, timeline, motion capture, procedural, face, acting, cinema, motion, morph, strip, cubic, history) passed. No Blender, APK, emulator, phone, Studio or Rust run. The per-workstream code was not independently reviewed.

### Second pass · 12/30

The same six workstreams closed listed gaps on `6f9c5e4`; details are under "Round 2" in each notes file. This table replaces the state table above. Evidence is still desktop only (Node, headless Chromium with simulated touch, Blender 5.3.1 where named).

| Phase | State | Main open items |
|---|---|---|
| G6.03–09, 11, 12, 16 | Complete on desktop | No device check. Imported and non-active facial clips are not written to animation files; cubic key values cannot be offset. |
| G6.10 | Partial | Foot-phase sync tried only on one generated creature; skating not measured. |
| G6.13 | Partial | FBX import tested only on Blender-written binary files; C3D rejected. |
| G6.14 | Partial | Dropout repair misses its position target (0.01017 against 0.01); kept as a `todo` test. |
| G6.15, G6.17 | Built, not accepted | Rendered motion not watched; synthetic clips only. |
| G6.18 | Partial | Morphed export verified through GLB; FBX export of morphs not compared. |
| G6.19, G6.20 | Built, not accepted | Videos rendered but only reviewed as frames; flat feet, a trailing planted leg and block-edge clipping remain. |
| G6.21–23 | Partial | No cloth, obstacle avoidance or branching behaviour graph. |
| G6.24–26 | Partial | Bone faces have no editor control; raised tongue reads poorly from the front; no aligned-speech benchmark. |
| G6.27–29 | Partial | No phone or Studio check; no off-thread posing or thermal tests. |
| G6.30 | Open | Not run. |

Generated people with the wider face set now use 43 of 48 authored shape slots (5 free, previously 14). On-device FBX import vendors three 0.180.0 `FBXLoader` and fflate 0.8.2 (MIT). Round 1 timeline multi-select was broken and is fixed.

Results on the merged tree: `npm run check` 1474 pass, 0 fail, 0 skipped, 1 todo of 1475. The 20 browser scripts run for this pass succeeded; one needed a pause before a tap that followed a touch drag. No phone, emulator, Studio or Rust run. The code was not independently reviewed.

### Third and fourth passes · 12/30

Round 3 (review, timeline, capture, procedural, face, cinema) was cut off by a usage limit; round 4 finished it with eight workstreams. No further phase is closed. This table replaces the one above; details are in each notes file.

| Phase | State | Main open items |
|---|---|---|
| G6.03–09, 11, 12, 16 | Complete on desktop | No device check. |
| G6.10 | Partial | Planted feet stay within 1% on the generated person; some Spider and Demon blend weights and all Hound and Crawler weights do not (13 `todo`). |
| G6.13, G6.18 | Partial | FBX tested on generated files only; C3D rejected. |
| G6.14 | Partial | Dropout position target now met (0.00118 against 0.01); detection limits remain. |
| G6.15, G6.17 | Built, not accepted | Synthetic clips; no human playback review; knee flick at toe-off. |
| G6.19–23 | Partial | Heel-to-toe feet, behaviours and obstacle walking added. No path finding, cloth bake, graph canvas or motion matching; knees visibly bent. |
| G6.24–26 | Partial | No editor control for bone faces; no human-aligned speech benchmark; a second voice is animated as speech. |
| G6.27, G6.28 | Partial | No phone check of the export worker or adaptive preview. |
| G6.29 | Partial | No Studio import; a 60 s take at 60 bones is too long for binary FBX. |
| G6.30 | Open | One of five scenes built; no phone run. |

Rig keys are now packed in project packages (60 bones × 60 s: 18.4 MB to 6.4 MB). Older app builds cannot open the packed keys. The hosted MCP relay needs redeploying to offer the new FBX `clip` option.

Results on the merged tree: `npm run check` 1532 pass, 0 fail, 0 skipped, 13 todo of 1545. All 91 browser scripts then present were run before the last two fixes (undersized Gap 6 controls; Render with no cameras crashed). After the fixes `tool-reach-touch`, the Gap 6 touch scripts and the box state of `every-control-touch` pass; its other states were not rerun. `surface-cache-touch` fails here and on `b9555a4` alike; `glb-import-touch` needs a fixture file and was not run. No phone, emulator, Studio or Rust run.

### Fifth pass · 20/30

Eight workstreams on the twelve phases with work missing. G6.10, 13, 14, 18, 21, 22, 23 and 24 close on desktop. This table replaces the ones above; details are in each notes file (nla, mocap, studio, procedural, cinema, behaviour, face).

| Phase | State | Main open items |
|---|---|---|
| G6.01–09, 11, 12, 16 | Complete on desktop | No device check. |
| G6.10 | Complete on desktop | Foot locking covers two-bone legs with detected plants, not typed ones. Motion not watched. |
| G6.13, G6.14 | Complete on desktop | Tested on generated and synthetic data only; C3D not imported. |
| G6.18 | Complete on desktop | Sculta's FBX import is motion only; morphs return through GLB. |
| G6.21 | Complete on desktop | Arms and tail are not checked against obstacles. |
| G6.22 | Complete on desktop | First Play after an edit freezes while cloth bakes (9.5 s for a 6 s walk). Cloth has no sway in Roblox, FBX or long GLB exports. Looks judged from stills. |
| G6.23 | Complete on desktop | Motion matching not adopted: no licensed motion database, and the generator meets the bounds. |
| G6.24 | Complete on desktop | Brow, cheek, lid and lip bones tested in Node only. |
| G6.15, G6.17 | Built, not accepted | Rendered motion not watched; synthetic clips only. |
| G6.19, G6.20 | Built, not accepted | Needs a person to judge the motion at normal and slow speed. |
| G6.25 | Partial | Speech cues come from Rhubarb run outside the app; no human-aligned benchmark. |
| G6.26 | Partial | No real-speech sync, device listening or Studio import. |
| G6.27, G6.28 | Partial | No phone check of the export worker or adaptive preview. |
| G6.29 | Partial | No Studio import. |
| G6.30 | Open | One of five scenes built; no phone run. |

Results on the merged tree: `npm run check` 1573 pass, 0 fail, 0 skipped, 0 todo. 92 browser scripts were run: all pass except `surface-cache-touch` (fails on `b9555a4` alike) and `glb-import-touch` (needs a fixture file, not run). `every-control-touch` needs about 25 minutes and passed on its own. Four faults found by this pass are fixed: unnamed Face bones sliders, the key editor's track list filling late, an outdated export check for baked cloth, and a clash between the two walking planners' merge. No phone, emulator, Studio or Rust run. The merged code was not independently reviewed.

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
- [x] ~~G6.02 Research and benchmark mature open-source alternatives; document licenses, pinned revisions, quality and integration costs. Select foundations with evidence.~~
- [x] ~~G6.03 Unified animation data contract: stable object/bone IDs, bind/rest transforms, units, time in seconds, quaternion conventions, morph channels, versioned serialization and backward compatibility. Round-trip legacy and new projects.~~
- [x] ~~G6.04 Typed animation graph runtime: clips, parameters, blend nodes, masks, state machines, transitions and validation. Reject cycles where unsupported; deterministic evaluation and bounded resource use.~~
- [x] ~~G6.05 Touch-friendly visual graph editor: nodes, sockets, connections, zoom/pan, selection, groups, undo/redo, live preview and actionable errors. Verify actual graph edits change playback.~~
- [x] ~~G6.06 Graph state machines and blend spaces: 1D/2D blending, transition conditions, exit times, interruption, additive layers and synchronization. Test boundary conditions and transitions without discontinuities.~~

### B — Nonlinear editing
- [x] ~~G6.07 Multitrack NLA timeline: clips, layers, tracks, grouping, selection, trimming, splitting, duplication, snapping and markers. Verify edits survive save/reopen.~~
- [x] ~~G6.08 Time remapping: speed, reverse, loops, ping-pong, holds and editable timing curves; preserve source clips and events.~~
- [x] ~~G6.09 Advanced curve editor and dope sheet: stepped, linear, cubic and Bezier interpolation, tangent handles, quaternion continuity, key reduction and multi-key editing.~~
- [x] ~~G6.10 Layer blending: override/additive, bone masks, per-channel weights, crossfades and synchronized locomotion. Verify no double transforms or unintended facial changes.~~
- [x] ~~G6.11 Animation library: reusable poses, clips, actions, metadata, thumbnails, search, presets, versioned import/export and nondestructive editing.~~
- [x] ~~G6.12 Timeline/graph integration: deterministic scrubbing, playback, events, undo/redo, autosave, recovery and offline operation; verify long timelines and repeated edits.~~

### C — Motion capture and interchange
- [x] ~~G6.13 Import BVH and supported FBX/glTF/GLB animation; investigate C3D and other useful formats. Validate axes, units, frame rates, hierarchy and malformed files; clearly report unsupported features.~~
- [x] ~~G6.14 Mocap cleanup: noise filtering, spike removal, gap interpolation, resampling and key reduction; quantify motion error against reference data.~~
- [ ] G6.15 Skeleton mapping and retargeting: semantic bone maps, rest-pose alignment, scale compensation, twist distribution, missing bones and user overrides. Test differing proportions and hierarchies.
- [x] ~~G6.16 Root motion extraction, in-place conversion, trajectory editing and loop closure; prevent double root movement.~~
- [ ] G6.17 Foot contact detection and locking: IK targets, pelvis compensation, contact transitions, slope/stair fixtures and measurable foot sliding.
- [x] ~~G6.18 Motion interchange round trips: preserve timing, bone motion and supported morphs through external formats and Sculta projects. Compare sampled world-space transforms and deformation, not just file existence.~~

### D — Procedural animation
- [ ] G6.19 Procedural locomotion: idle, walk, run, turn, acceleration and stopping; speed/stride adaptation and planted feet.
- [ ] G6.20 Creature animation: quadrupeds, multi-legged creatures, tails, wings and nonstandard limbs; configurable gait and phase offsets.
- [x] ~~G6.21 Procedural pose controls: look-at, aim, reach, balance, terrain adaptation and constraint-aware IK; integrate existing Gap 5 solvers rather than duplicating them.~~
- [x] ~~G6.22 Secondary motion: spring bones, hair, cloth and accessories using existing Gap 3/5 systems; stable time stepping, collision limits and deterministic baking where supported.~~
- [x] ~~G6.23 Motion synthesis and reusable behavior graphs: parameter-driven locomotion, gestures, reactions, seeded variation and optional motion matching where benchmarks justify it.~~

### E — Facial animation and lip sync
- [x] ~~G6.24 Facial expression editor: existing facial bones/morphs, expression mixing, gaze, blinking, jaw, brows, cheeks and asymmetric controls; avoid conflicts with body correctives.~~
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

## Independent Gap 6 bug-fix swarm — QA87 (2026-12-24)

Six workers, root integration, on `gap6` only, starting at `e4fab42a71013f80d1135ba2c454a2840f2632c0`. This fixes the defects from independent visual/frame review and cape testing. **20/30 remains the recorded roadmap acceptance count.** The four locomotion/retarget phases need broader real motion and playback-quality acceptance; physical Android and Studio remain deferred. This is not a claim of production-realistic gait.

- **G6.15/17:** smooth short ordinary flat-ground swings near contact boundaries using a guarded interpolation/reach reserve, preserve authored curved/reversing/terrain/toe-roll and midair exits; fix tiny IK direction dead zone. Actual editor synthetic BVH, 17/17 bones, 91 frames: locked maximum knee second finite difference 0.1117 → 0.0474 m/frame² and feet 0.0424 → 0.0258; planted drift 0.0003 → numerical zero; mesh minimum -0.0003 m, unchanged numerical tolerance. No genuine captured-motion/physical claim.
- **G6.19:** named human rig trunk lean, counterrotation, relaxed articulated fingers/wrist, measured arm swing, deliberate pivot clearance; controlled sprint lift, fixed rolled swing boundaries and retained knee flexion. Full 14s actual editor trace: mean sprint forward lean 15.82° → 21.31°, whole-trip knee second difference .36222→.28906 m/frame², feet .24122→.16378; planted contacts exact. Sprint-specific fixture knee .418→.1555 leg-height, foot .278→.1505; hip drop increases .0902→.18029m (tradeoff). Walking stair tests preserved; natural sprint still stylized.
- **G6.20:** coherent creature spine/neck/head counter-motion and reconstructed complete swings; Hound knee .30679→.25926m, feet .21004→.15267. Spider 341→120 steps, foot .69165→.12747, knee .42191→.24710; cap 3.224m/s on standard rig. Crawler contact error .027327→numerical zero, knee .45053→.30432, foot .22284→.13867; cap 3.850m/s on standard rig. Both caps scale by limb geometry and are explicitly surfaced in editor. Demon lean and extra arm cycles: same-side arm-pair bone centerline separation .0000397→.2061m, not full triangle collision proof. Creature and human paths retain ground contact under measured fixtures.
- **G6.22/27:** cooperative deterministic cloth preparation before timeline and cinematic playback. Progress/Stop, frozen playhead, edit invalidation and resume, state restoration per slice, unchanged-view draw throttling, cached replay, exact GLB. Baseline actual Chromium Play 183 pose evaluations in one event-loop turn, 2887ms long task; final max 3 per turn, user can cancel, no time skip. Isolated amended fixture cold 13.117s and longest task 180ms, edited retry 3.212s/81ms; integrated concurrent-load run cold 21.885s and retry 38.506s, with software-renderer/host outlier 6428ms (NOT hard latency bound). Integrated cached Play 90.4ms, Stop first observed frame 61.7ms; 323 cape vertices and 241 morph targets, five GLB key comparisons max 2.4524e-7m. Actual timeline and cinematic cancellation/replay tests passed with no page errors. Direct uncached GLB export remains synchronous and 30s cloth export cap remains. Cinematic pre-roll exact but in-progress cinematic edit may require replay. Physical Android responsiveness unverified.

Verification frozen runtime local `5dd7c1870c4ca7c1da8dd3f838e9e9a59c97e433`, tree `7003ff48fee2dc1edad24a0833f6486a5ce4ab7e`. Pinned unchanged Rust WASM SHA256 `2b1749738a68ca5adbb2387d2f282001b04d333cb765005693d6cea9a22d4b58` recovered from verified QA86 (same source revision `00e82449f6bc806a746f0d839e329c84250fed1c`); no fresh native Rust test claim. `npm run check` syntax stage then `node --test --test-concurrency=4 tests/*.test.mjs`: **1589/1589**, zero fail/skip/cancel/todo, 417.313s. Integrated focused 82/82, actual `tests/gap6-cloth-responsive-touch.py`, `tests/gap6-cinema-cloth-touch.py`, `tests/gap6-motion-independent-qa.py` (five rigs, 421 samples each, 105 rendered PNGs, no page errors), `tests/gap6-motion-compare.py`, `tests/gap6-mocap-independent-qa.py`. Ordered frames inspected; cannot substitute for human normal/slow playback review. No new music or speech generated.

Gradle 8.9 / AGP 8.7.3 / JDK17 / SDK35 `:app:testDebugUnitTest :app:assembleDebug :app:assembleRelease` passed, 79 tasks, release lintVital passed; JVM 8/8, zero failed/errors/skipped. Ordinary debug 12,869,597 bytes SHA256 `3e2d95b23e42b2805150b4ac9d2523d681fa04b88467439e6b24b011c476233b`; unsigned release 12,177,721 bytes SHA256 `5ffdff8291be11f587eddfe058d20775852711d3ce485302a6e56c62489cb204`. Both 429 exact assets, CRC and alignment validated, debug v2 signature verified. Local isolated QA87 with package `dev.sculta.mobile.gap6qa`, version 87, 12,222,536 bytes SHA256 `0ef38dc66bb6c2a7852536560ce571b5f8c1d66c408c4660840d822a6d559669`, 429 exact assets, CRC, v2/v3 signature, alignment and launcher verified; isolated signing key and temporary Gradle package override not committed. Coexists with previous ordinary Sculta rather than uninstalling or overwriting projects. Not installed or launched on physical Android/emulator/Studio. Build-only evidence; no hardware or full release acceptance claim.
