# Gap 20 diagnostic batch

Branch `gap20` from `b745dee1`. Use `git log -1 --format=%H -- tests/gap20-reference.json` to identify the reference commit. Codex reviewed the implementation and captured fixtures. Independent human review remains open.

Open **Export checks → Quality dashboard**. Select an editable mesh, pin a baseline, then scan. Red points are temporary and can include warnings. Review the individual findings before editing. The percentage counts tested categories without warnings. Any blocking finding suppresses the percentage. This measures diagnostic results, not artistic quality. The baseline stays in memory. Identification uses live object UUIDs. Reopening a file can create new IDs.

| Item | Delivered and exercised | Remaining scope |
|---|---|---|
| 01 | Live schema and control inventory with subsystem, candidate source and test files and missing-evidence flags. `tests/gap20-operations.py` now also calls every MCP operation in the running editor: 259 of 259 are refused with access off, all edit operations are refused in read-only mode, and all reject unknown or missing input, each time with the project unchanged. 54 of 156 edit operations were seen to change the project with generated input. | Generated input cannot reach the other 102: 75 refused it with a reason, 17 replied without a change the observer can see (mostly simulation playback, which is not project data) and 10 were not run (a worker, a job, a file, or rollback itself). Editor buttons keep the earlier unresolved counts. |
| 02 | Selected surface reports coincident vertices, degenerate triangles, winding, inverted vertex normals, nonmanifold edges, bounded transverse crossings and coplanar overlaps. **Repair this mesh** previews before and after, then edits the mesh in one undo step. It removes collapsed and duplicate triangles, refuses coincident duplicates with conflicting vertex attributes, welds identical vertices along a shared edge, turns mixed or inside-out faces and fixes wrong normals. Openings, touching shells, inner cavity walls, UV seams, material groups, weights, morphs and protected regions keep their data. MCP: `ai_inspect_repair_plan`, `ai_inspect_repair_apply`. | Self-intersections, coplanar overlaps and nonmanifold edges are located, not rebuilt. The pair search flags exhaustion. Meshes with modifiers, sculpt levels or layers are refused. |
| 03 | **Show edge flow** overlays poles and the closed loops around each joint. **Compare neutral and bent** overlays both shapes and colours stretched and squashed edges, with counts of collapsed and stretched faces and the bones to blame. MCP: `ai_inspect_topology`. | Loops need a mesh that is at least 85% quads. Sculta's reduced triangle human shows cyan bone-weight transitions. Quad loops remain untested there. Loop counts are proven on a generated arm only. |
| 04 | Six named joint probes restore bone rotations and report sample number, stretch, contraction and local crossing depth. Missing bone matches are untested. | Samples use a generated 30 Hz clock, independent of the timeline. Depth is the shorter crossed edge segment in local coordinates. Testing anatomically distinct rigs and whole-body signed distances remains open. |
| 05 | Four-slot skin correction compares unrestricted nearest and same-side donors, keeps binding indices, honors session and explicit locks and skips incompatible donors. Crossed-arm fixture and history tested. | Requires recognizable bone names and compatible slots. No new bone assignment. Synthetic crossed weights passed touch apply and history. Generated rig reload passed below. Production motion clips remain open. |
| 06 | Select an inner mesh after scanning and enter garment vertex IDs. Preview, cancel, stale checks, apply, undo, redo, project recovery and both exports tested. Split seam selections are refused. | Static nearest-face projection assumes outward winding. No continuous layered collision or animated seam guarantee. |
| 07 | UV0 orientation, strict area overlap, stretch, relative density, source map dimensions, tangent and two-texel border warnings. No UV writes. | See channel inspector below. Texture transforms and wrapped chart spacing remain untested. |
| 08 | Clip key inspection reports target misses, duplicate root channels, sign flips, holds, possible world-space foot slide and end differences. Quaternion antipodes are equivalent. | Contact is inferred near each foot’s minimum world Y at 30 Hz. Uneven ground, IK evaluation, loop intent and deliberate holds require human review. |
| 09 | Rigid panel snapshots before stepping and restores on nonfinite values, extreme state and detected static box crossings. Cache budget guard tested separately. | No universal constraint or streaming-cache watchdog. Moving obstacle tunneling remains unverified. |
| 10 | GLB and binary FBX reimport with ordered world matrices, joint and morph names, per-corner UV comparison, map metadata and five time samples. | Reordered meshes, animation baking, texture pixels, skin matrices and detailed morph values need deeper comparison. |
| 11 | Adds profile limits, duplicate names, attachment presence and named cage pairing to existing Studio preflight. | No Studio verification, complete attachment semantics or geometric cage fit validation. |
| 12 | Six browser animation callbacks, scan duration, mesh arrays, map estimates, bone matrices and direct history buffers. | Frame interval includes scheduling. The follow-up measures unique CPU buffers. Per-pass GPU timing and full residency remain open. |
| 13 | Local two-revision project checkpoint per displayed name, SHA-256 verification, atomic IndexedDB replacement, corruption fallback and confirmed restore. | Identical names share a slot. No collection of arbitrary external audio, links or caches. Offline clean-install migration recovery unverified. |
| 14 | Existing rendered cleanup review and explicit local repair previews. Cancel, stale and unchanged selection tested on fit. | Unified diff and denial across all AI operations and MCP repair parity remain open. |
| 15 | Pinned scene comparison by ID, geometry change hints, field differences, raw findings, confidence per category, untested categories and score suppression. | Only tested scope, limited and untested labels are used. Fingerprints stop at 16 MiB and cannot prove equality. Persistent historical identity matching is outside the live comparison. |
| 16 | Pinned geometry, lighting, camera implementation, browser, renderer, stills and eight-frame orbits reproduced twice. Both rates checked with ffprobe. | Static synthetic patch and factory flange only. Back-facing views of the one-sided patch can be empty. No claim of animated clothing quality. |

## Reproduction

Use Node 22.24, the prepared WASM and Three.js assets, Chromium 156.0.8078.79 with SwiftShader, Playwright, Pillow 13, FFmpeg 7.1.5 and Blender 4.3.2. Fixture hashes are strict. Review changes before refreshing references.

```sh
CHROMIUM=/usr/bin/chromium node scripts/gap14-mcp-inventory.mjs > /tmp/inventory.json
CHROMIUM=/usr/bin/chromium node scripts/gap20-audit.mjs --live < /tmp/inventory.json > /tmp/audit.json
node --test tests/gap20.test.mjs
node tests/gap20-depth.mjs
python tests/gap20-review.py
npm run check
python tests/gap20-touch.py /tmp/quality
python tests/gap20-visual.py /tmp/quality
blender -b --factory-startup --python-exit-code 1 -P tests/gap20-blender.py -- /tmp/quality
gradle --offline --no-daemon --max-workers=2 :app:testDebugUnitTest :app:assembleDebug
```

The default 672-triangle flange produced two false crossings at duplicated seam endpoints. A reduced fixture failed before the shared-edge fix. The repeat scan had zero blockers. Scans took 41.6 and 52.5 ms. Mean frame intervals over five intervals were 83.32 and 66.68 ms under concurrent testing. Baseline browser heap samples were 28,189,580 and 26,037,694 bytes. These are whole-page observations on Cloud, not phone or GPU measurements.

The static fit changed one point from −0.04 to +0.001 relative to a unit lining triangle. Blender measured +0.00100000005 after both exports. Two untouched offsets stayed zero within 1e−5. Both scenes had 674 triangles. The 384×384 nine-view sheet changed by 7,477 pixels. Frame differences at 128×128 were 2,895, 2,111, 0, 0, 0, 0, 97 and 2,133 pixels. The left and right halves of each playback show before and after. Eight frames play in one second at 8 fps and four seconds at 2 fps.

## Device checklist

- [ ] On Android, select the factory flange and check marker removal, scrolling and profile switching.
- [ ] Reopen a checkpoint offline. Check failure handling with storage pressure and two projects with distinct names.
- [ ] Verify crossed-arm weights and fitted garments on three body shapes through six coordinated poses in the editor, Blender and Studio.
- [ ] Measure frame time and memory on the Tecno Spark 10 Pro when device testing resumes.

## Build evidence

The full run passed 3,239 checks before adding the final seam fixture. The focused run passed 13/13 including that case. The prepared Rust fork at `00e82449` passed 458 locked release tests across CLI, lang, core, MCP, print and server. Gradle 8.9 reported 25 passing JVM tests. The debug package uses version 0.4.3 code 7, launcher `dev.sculta.mobile.MainActivity`. APK v2 signature and four-byte alignment passed. All 817 source assets matched the packaged bytes. SHA-256 `80aef2c0f26fc1f777a8a3c54354cbb271676aa40971ae54441782de2d609ce2`. No emulator, physical phone or Roblox Studio run.

## Follow-up to 1bf2460

The editor used a synthetic four-point rig with ten bones. It selected donor 2 on the left instead of the nearer right donor 1. The locked spine stayed at 0.25. The other 0.75 moved to the left arm. Undo and redo restored the exact float values. All six pose probes ran, including walk frames 0, 15 and 30. The shoulder probe found a maximum edge ratio of 2.096. Some bones have no influenced vertices on this small fixture. This checks the sampled calculations and restoration only.

World contact tests detected 0.3 units of parent-driven drift and zero drift with an equal opposite foot translation. The audit uses scratch transforms, at most 1,800 frames per clip and 150,000 chain evaluations per scan. The live dashboard recorded the fitted vertex buffer as changed with constant counts, cleared that difference on undo, and reported limited confidence. Unit tests verified order independence and null scores for blockers. The follow-up scan took 62.4 ms with a 66.66 ms browser interval and 29,648,455 bytes of whole-page heap at baseline. The same review and orbit hashes passed again. Blender repeated the six imports successfully.

The follow-up debug APK has SHA-256 `8513b629580bfca6649fc9271f67e275c91a11055544354adb2b3ef2d7642f24`. JVM tests passed 25/25. Signature, alignment, launcher, package and 817 asset comparisons passed again.

### Live validation of pose, animation and review

The generated 30 Hz stress clips sample half and full joint travel and opposite walk phases. For a separate two-face crossing of known depth, all 13 samples returned edge [3,4], face 0, penetration 0.25 and stretch 1 within 1e−6. The depth metric covers transverse crossings only. Camera, rig and triangle limits are recorded above. A production character pass remains outstanding.

A Chromium import fixture injected a duplicate hips channel, a half-second constant interval, 0.3 units of foot drift, a quaternion sign reversal, a missing target and a loop cut. The editor reported all six. A constant interval or a loop cut can be intentional. Treat those as review prompts. The Studio layered profile reported both missing cages and the missing attachment, suppressed the score, and localized the overlapping UVs and degenerate face 12.

The read-only MCP inspection found one degenerate face. The phone rejected the MCP apply request without changing the model or history. Mobile review rendered both versions and rejected an attribute-version change. Approved cleanup inserted one 12-triangle copy of the 13-triangle fixture. Cancel and undo restored the original state. Redo restored the copy.

The browser registration audit found 1,104 controls with direct handlers and 257 with possible ancestor delegation. Registration sites can include obsolete assignments. Chromium warned that a meta element cannot enforce the frame-ancestors directive. Serve that directive as an HTTP header for hosted deployments. No security policy was relaxed for the test.

Final follow-up regression on the packaged app source passed 3,243/3,243 with no skips. The focused 42-test run included wardrobe, skinned poses and viewport root export. The generated depth fixture is a separate Node command. Find the follow-up commit with `git log -1 --format=%H -- tests/gap20-depth.mjs`.

### G20.01 to G20.03 follow-up

Limits set before the work: positions match at a millionth of the largest side, a collapsed triangle has two corners at one position, thin triangles with three separate corners are reported and kept, a repair may never add open or nonmanifold edges, and analysis stops at 30,000 vertices or triangles.

A fault in 04 turned up here. The pose tester matched none of Sculta's own leg bones (`hipL`, `kneeL`) and turned `forearmTwist` in place of `elbowL`. It also rotated raw local axes, so a rolled bone twisted when it should bend. It now knows those names, bends around body directions and moves follower bones. A test bends one arm with two different bone rolls and gets the same result.

| Item | Command | Result |
| --- | --- | --- |
| 01 | `python tests/gap20-operations.py report.json` | 260 operations, 0 refused calls that changed the project |
| 02, 03 | `node --test tests/gap20-repair.test.mjs` | 10 tests |
| 02, 03 | `python tests/gap20-repair-touch.py folder` | Touch, cancel, apply, undo, redo, read-only denial, save and reopen, human elbow and squat |

On a 28,800 triangle knot, Node took 0.7 s to repair and 0.5 s for edge flow, with 166 MB heap in use. This is a desktop figure and says nothing about a phone. Not covered: a phone, Roblox Studio, a second reviewer.

### G20.01 follow-up on 77833be5

The fresh 390×844 Chromium inventory mapped 1,851 initial controls and 260 phone operations to candidate sources. The previous 562 unresolved rows are superseded. 1,104 controls had direct registrations and 261 had possible ancestor delegation. Other evidence includes DOM construction or lookup, dynamic field readers, native dialog behavior and literal references. None proves correct output alone. 1222 entries lack a literal test match. Conditional controls and individual behavior verification remain open.

All 29 focused tests passed. All 260 operations rejected malformed arguments in the contract test. The live denial pass excluded the capabilities query and covered 259 operations. Five scene fixtures recorded 54 changed edits, 75 refusals, 17 successful replies with no observed change and 10 unrun edits. No refusal changed the tracked state. The terrain probe verified denial, insertion, undo and redo against one mesh, 8,960 triangles and one history step. Chromium still warns about the frame-ancestors meta directive.

Review these unchanged replies against their intended outputs. Selection, exports and transient simulation state may leave the project fingerprint unchanged.

- `sculta_select`
- `sculta_rig_autorig_humanoid`
- `sculta_weight_lock_bone`
- `sculta_rig_face_pose`
- `sculta_phys_sim_start`
- `sculta_phys_sim_step`
- `sculta_phys_set_settings`
- `sculta_phys_play`
- `sculta_phys_pause`
- `sculta_phys_step`
- `sculta_phys_reset`
- `sculta_phys_undo`
- `sculta_phys_redo`
- `sculta_phys_export`
- `sculta_vfx_tune`
- `sculta_ai_inspect_cleanup_apply`
- `sculta_ai_physics_step_apply`

Run with CHROMIUM set to the installed executable.

```sh
node --test tests/gap20*.test.mjs
python tests/gap20-operations.py /tmp/operations.json
node scripts/gap14-mcp-inventory.mjs > /tmp/inventory.json
node scripts/gap20-audit.mjs --live --operations /tmp/operations.json < /tmp/inventory.json > /tmp/audit.json
```

### Targeted checks for the 17 unchanged replies

All 17 passed focused checks in a fresh 390×844 Chromium session. The original outcomes remain in the report. The targeted tests exercise valid inputs and explicit preconditions. They cannot establish that every earlier generic call produced the desired result. A chain rig verifies a facial control evaluation only. Physical deformation, every conditional editor control, external worker workflows and full individual test coverage remain open.

| MCP operation | Verified effect |
|---|---|
| sculta_select | Selected UUID after clearing selection |
| sculta_rig_autorig_humanoid | Unbound inference returned hips |
| sculta_weight_lock_bone | Locked and unlocked slot zero in the live rig |
| sculta_rig_face_pose | Evaluated jaw control at 0.4 |
| sculta_phys_sim_start | Created preview points at time zero |
| sculta_phys_sim_step | Preview clock advanced |
| sculta_phys_set_settings | New seed read through scene inspector |
| sculta_phys_play | Running and nonzero step count at pause |
| sculta_phys_pause | Paused with positive step count |
| sculta_phys_step | Three additional steps |
| sculta_phys_reset | Step count returned to zero |
| sculta_phys_undo | Previous seed restored |
| sculta_phys_redo | New seed restored |
| sculta_phys_export | Nonempty snapshot with matching schema and expected seed |
| sculta_vfx_tune | Effect readback changed after explicit size setting |
| sculta_ai_inspect_cleanup_apply | 13 triangles to 12 on a copy, clean repeat unchanged |
| sculta_ai_physics_step_apply | Plan unchanged, approved snapshot changed exported bodies |

Run after generating the inventory and operations reports above. The updated audit keeps the broad result and adds the narrower observation under `liveContract.followUp`.

```sh
python tests/gap20-outcomes.py /tmp/operations.json /tmp/annotated.json
node scripts/gap20-audit.mjs --live --operations /tmp/annotated.json < /tmp/inventory.json > /tmp/audit.json
```

All 29 Gap 20 Node tests passed. Only audit scripts, tests and documentation changed.

### Editor control readback

On the efd23195 app assets, 40 controls passed a 390×844 Chromium 156.0.8078.79 SwiftShader fixture. The test reads Studio and performance settings from the viewport, reloads the custom performance profile and checks scene paging and reset. It rejects zero translation without adding history, then checks all 664 vertices after moving 0.005 along local Y. The complete Draw input combination changed 128 vertices through WebGL2. Largest coordinate error against the CPU brush was 7.45e−9 at a 1e−7 tolerance. Both edits passed exact undo and redo. The brush inputs were tested together. Other combinations, physical hardware and other panels remain open.

The audit attaches observed values by control ID and rejects a mismatched tracked asset tree. Untracked dependencies are outside that fingerprint. After workspace recovery, this run used the existing wasm/sculta.wasm from the pinned Rust checkout with the 0.4.6 wrapper and Three.js 0.180.0. No Android package was changed. All 30 focused Gap 20 Node tests passed.

```sh
python tests/gap20-controls.py /tmp/control-check
CHROMIUM=/usr/bin/chromium node scripts/gap14-mcp-inventory.mjs > /tmp/inventory.json
CHROMIUM=/usr/bin/chromium node scripts/gap20-audit.mjs --live --controls /tmp/control-check/controls.json < /tmp/inventory.json > /tmp/controls-audit.json
node --test tests/gap20*.test.mjs
```

### G20.02 and G20.03 follow-up on 6f7e83d

- [x] ~~Protect coincident faces with different corner attributes.~~ On a closed box with a rotated duplicate triangle and one changed UV, 6f7e83d silently removed the extra face. Repair now compares corresponding corners including morph attributes before removal. A mismatch stops the operation before mutation. The identical duplicate still repairs.
- [x] ~~Show joint transitions on posed triangle meshes.~~ Cyan segments interpolate equal parent and child weights through each triangle. Each endpoint requires at least 25% weight from each bone. This can leave gaps near multi-bone blends. The report counts segments separately from green quad loops. Both overlays use displayed vertices at inspection time. Run the check again after changing pose.
- A translated arm fixture checks all 24 segments against the elbow plane. The first human screenshot showed detached rest-pose lines. After correction, visual inspection and the scene buffer check found 878 segments on the posed human with 431 poles and 62% inferred quad coverage.
- `node --test tests/gap20*.test.mjs` passed 32/32. `python tests/gap20-repair-touch.py /tmp/g20pics2` passed in Chromium at 390 × 844. Cancel, apply, undo, redo and save/reopen preserved the repaired 672-triangle result with zero open, nonmanifold or winding edges. Elbow bend reported 12 collapsed faces across 8,729 inspected edges. Diagnostics do not correct the rig.
- [ ] When Tecno testing resumes, inspect cyan transitions in a bent pose and check repair refusal on conflicting UVs.
- Full `npm run check` reported 3,239 passed, 20 skipped and zero failed. `python tests/gap20-touch.py` and `python tests/gap20-review.py` also passed.

### Weights and static layer fitting

- [x] ~~G20.05 regional weight transfer.~~ Compact Sculta limb names now participate in side detection. Missing weights use compatible regional slots and wrong-side locks refuse correction. Chromium repaired an injected 75% right elbow influence on generated human vertex 3702, verified undo and redo, reopened the project and reran elbow bending. The crossed-arm control compares the unrestricted nearest donor with the same-side donor. This does not add new binding indices or infer anatomy from unknown labels.
- [x] ~~G20.06 selected static layer pair.~~ Choose the selected outer mesh and inner reference (skin or lining) per pass. The report measures residual clearance including selected penetrations outside the search depth, skipped count, movement and separation of coincident seam groups in world units after buffer rounding. The fixture moved a seam 0.15 units with zero separation and reported 1.025 units unresolved. Animated layers, arbitrary sewing correspondences and automatic layer classification remain unsupported.
- Bend reports now identify the worst 16 faces with vertex IDs, retained area and dominant bones. All 12 original human warnings involve elbow or elbow-half influences. The worst face 3478 retained 3.41% area. These are same-side deformation problems and remain open.
- Passed 34/34 with `node --test tests/gap20*.test.mjs`, plus `python tests/gap20-repair-touch.py` and `python tests/gap20-touch.py` in Chromium. No physical device test.

### UV inspection and physics guards

- [x] ~~G20.07 selected-channel overlays.~~ Inspect UVs reads UV0–3 without modifying coordinates. Choose mirrored, flat, stretched, overlapping, relative density, border, chart spacing or tangent markers. Missing image dimensions on assigned texture slots are reported. Charts join across matching position and UV edges. The two-texel heuristic uses the smallest mipmapped map dimension, ignores texture transforms and does not infer absent artistic intent. Up to 250k candidate pairs, 2,000 pair findings and 10k marker inputs. Incomplete scans are flagged.
- [x] ~~G20.09 rotated static boxes.~~ Segment clipping in wall space detects through-crossings and restores state. Invalid cache telemetry fails before stepping. Local playback stops on guard failure. Finite body radii, rotating obstacles, live cache accounting and individual constraint residuals remain open.
- 64 tests passed with `node --test tests/gap20*.test.mjs tests/*physics*.test.mjs`. Chromium `python tests/gap20-repair-touch.py` verified 672 flat UV2 faces and a missing UV3 warning. The unit fixture distinguished 1.28 texels between charts from a connected plane and preserved mirrored UVs.

### Delivery checks

- [x] ~~G20.10 ordered GLB and FBX inspection.~~ Static transform baking requires matching world-space corner positions within 1e-5 on changed meshes. Clip samples now compare duration and name and tolerate reordered tracks. Missing tracks are reported as omissions. A changed field remains explicitly changed. Mesh order, complex retargeting, actual image pixels and animation between samples remain unverified.
- [x] ~~G20.11 local compatibility checks.~~ The profile scan links named failures and warnings to selectable scene meshes. It reuses Studio scale and root-weight preflight. Layered pairs must be visible meshes and orphan cages fail. The attachment presence check is scene-wide. Publisher acceptance, geometric cage fit and conversion of attachments are unverified. Naming reference [Creator Hub caging setup](https://create.roblox.com/docs/art/accessories/creating/caging-setup).
- `node --test tests/gap20*.test.mjs` passed 37/37. `python tests/gap20-touch.py` verified layered rejection, selection by UUID, general profile GLB and FBX reimport and repair history in Chromium.

### Memory, recovery and preview safety

- [x] ~~G20.12 unique CPU buffer accounting.~~ Reuses geometryResources, deduplicates aliased views and walks nested undo arrays with depth and work bounds. Chromium measured 19,968 geometry bytes and 278,528 studio effect bytes on the flange. Array buffers exclude driver memory, decoded browser images and JS object overhead. Scan timings are separate from submitted frame intervals. Per-category draw timing remains open.
- [x] ~~G20.13 project schema validation during recovery.~~ Both checksum and unpackProject must pass before returning a revision or promoting it to backup. An incompatible current schema falls back to the previous readable revision. No external asset collection yet.
- [x] ~~G20.14 reject silent typed-array edits.~~ Fit and weight previews compare exact input snapshots capped at 16 MiB, report additional bytes and state the scope of affected poses. A changed lining without a version bump was refused with no history entry.
- `node --test tests/gap20*.test.mjs tests/gap18-core.test.mjs` passed 50/50. `python tests/gap20-touch.py` passed including checkpoint recovery and memory readback.

### Rigid world rollback

- [x] ~~G20.09 live contact cache and divergence guards.~~ After a guarded step, count numeric warm-start contact payloads and pair keys against the 64 MiB default including caller-reported cache bytes. Reject nonfinite contacts. For enabled fixed, ball, hinge and cone-twist links, reject anchor gaps exceeding four times the largest of the previous gap, local anchor lengths and one scene unit. Restore the entire pre-step snapshot on failure.
- `node --test tests/gap20*.test.mjs tests/*physics*.test.mjs` passed 69/69 including the 50-unit divergence and 32-byte cache budget fixtures. These are conservative diagnostics. Spring extension, slider limits, external streaming caches and moving obstacle sweeps remain untested.

### Exact repair previews

- [x] ~~G20.14 reviewed repair identity.~~ The MCP in-place repair now keeps one pending plan per editor and consumes it on apply. Switching selection, changing source buffers without a version bump, changing material groups or changing morph data invalidates review. Cleanup copies and in-place repairs report object IDs, affected pose scope and buffer costs. This scope does not cover all unrelated AI operations.
- `node --test tests/gap20*.test.mjs tests/gap14-materials.test.mjs` passed 55/55 before the portable fixture was added. Chromium `tests/gap20-review.py` and `tests/gap20-repair-touch.py` passed, including read-only denial, stale MCP refusal, fresh plan application and undo.

### Portable projects

- [x] ~~Collect sequence sources and proxies with the scene.~~ Delivery and recovery → Export project with media uses a versioned SCPM1 envelope, a SHA-256 payload digest, a validated ordinary project and length-prefixed unique media in reference order. Import verifies every referenced hash and file type before confirmation. A single IndexedDB transaction inserts media under the configured quota. Ordinary saves retain their existing format. Portable files require a reader with this feature.
- [x] ~~Fresh-storage media reopen.~~ `python tests/gap20-portable.py` saved from the live editor, closed its context and opened a new one with no matching media. Chromium loaded application files from disk only. The native bridge simulation restored the reference and 88-byte PNG with matching hash. `node --test tests/gap20*.test.mjs tests/*media*.test.mjs` passed 48/48 including missing and corrupted media checks.
- [ ] External simulation caches and arbitrary library references are outside this envelope. The 25 MiB Android file budget applies to the combined package. No native or physical test.

### Live CPU frame stages

- [x] ~~Measure completed preview frames during dashboard scans.~~ A transient probe records controls and preparation, animation playback, cloth and handles, editor budgets, preview geometry, skin effects, material setup and renderer submission. Discard interrupted frames and remove the probe in finally. GPU pass times, texture sampling cost and undo latency are not inferred.
- `node --test tests/gap20*.test.mjs tests/*performance*.test.mjs` passed 67/67. Chromium `python tests/gap20-touch.py` measured five completed flange frames with 6.42 ms mean renderer submission, 0.14 ms preview geometry, 0.10 ms editor work and 0.02 ms playback on this run. Submission includes driver waits. No claims about physical Android.

### Refreshed control inventory on d6097d0

- [x] ~~Resolve Python helpers that build selectors from literal prefixes.~~ The audit now finds 15 additional candidate test associations without treating them as live behavior. Five audit tests passed. Reused the inventory and live resolver commands above without optional evidence files.
- 1,857 editor controls and 260 MCP operations had source candidates. 1,104 direct registrations and 267 potential delegated registrations were observed. Four runtime probes returned three verified changes and one unchanged rejection.
- [ ] 1,204 rows still have no literal test association. A candidate source or a contract test does not verify its intended behavior. Dynamic panels and all valid argument combinations have not been exhaustively exercised.

### MCP change previews

- [x] ~~Expose a common impact record in previewOnly and phone approval.~~ Report selected geometry counts and position bytes, requested fields and exact object transform steps. Recompute before mutation, including after asynchronous snapshots. Selection changes and requested keyframe times are explicit. Unknown effects stay unverified.
- 93 tests passed with `node --test tests/mcp*.test.mjs tests/gap20*.test.mjs`. Chromium `python tests/gap20-review.py` matched the phone preview to the MCP result and rejected the transform with position and history unchanged.
- [ ] Exact diffs for every specialized AI operation remain open. Geometry bytes here describe current selection, not predicted allocation.

### Integrated editor and Android verification after 8523b2c

- [x] ~~Connect the live physics host to the rollback guards.~~ Both manual steps and playback use guardStep. Invalid world loading now fails before replacing the current scene or clearing undo. The fast crate fixture accepts valid speculative contact. The browser waits for a real physics step instead of a fixed sleep.
- [x] ~~Keep ordinary project import separate from portable media handling.~~ The original native import wiring test failed during integration. The standard path is restored, portable files are detected by prefix, and both Chromium import tests passed again.
- `python tests/gap20-operations.py /tmp/g20-operations.json` recorded 53 changed, 75 refused, 18 successful replies without a generic fingerprint change and 10 unrun edits. No refusal changed the measured project state. `python tests/gap20-outcomes.py /tmp/g20-operations.json /tmp/g20-outcomes.json` passed all 18 targeted checks including in-place repair and a clean repeat. These fixtures do not cover all valid inputs.
- `npm run check` with Xvfb on PATH and LUAU and FFMPEG configured passed 3,274/3,274 with zero skipped in 553.19 s. `gradle --no-daemon :app:testDebugUnitTest :app:assembleDebug :app:assembleRelease` passed 25 JVM tests with Gradle 8.9 and SDK 35. Both packages passed zipalign and launcher checks. All 820 asset files matched byte for byte. Debug v2 signature verified. Release unsigned. Debug SHA-256 `22423e681eb5a67402bb8320b2601dc7d50d6c626fc1588dacc15a0eb8f3a62b`.
- Blender 4.3.2 independently checked all six exports from `python tests/gap20-touch.py /tmp/finalquality` using `blender -b --factory-startup --python-exit-code 1 -P tests/gap20-blender.py -- /tmp/finalquality`. GLB and FBX both preserved the 672-triangle baseline and 674-triangle layered fixture, with selected normalized offset changing from -0.04 to +0.001. No emulator, physical Android or Studio run.

### Large geometry graphs

- [x] ~~G20.28 node capacity.~~ At 666da8ed a graph could hold 256 nodes but the result cache held 128. From 129 nodes the first results were evicted and every edit ran the whole graph again. The cache now covers a full graph and the cap is 1,024 nodes, or 2,048 after expanding modules. The 32 MiB cache byte budget is unchanged.
- [x] ~~G20.29 connectivity.~~ The cap is 4,096 links, with at most 1,024 leaving one node. Cycles, excess fan-out, unknown sockets, wrong types and a node past the cap are refused. The graph and its history stay as they were.

| Chain of box and transforms, Node 22 | Nodes re-run after editing the last node, before | After |
|---|---|---|
| 128 nodes | 1 | 1 |
| 129 nodes | 129 | 1 |
| 256 nodes | 256 | 1 |
| 1,024 nodes | refused | 1 (7 ms, against 179 ms for a first run) |

`node --test tests/gap20-graph.test.mjs` compares the cached result with a fresh run and reopens a 1,024-node project. `PLAYWRIGHT=<module path> node tests/gap20-graph-browser.mjs` drives the editor and its worker at 390×844 in Chromium. The first preview took 1.4 s and a repeat 0.12 s with all 1,024 results reused.

- [ ] When a High or Final run produces more than 32 MiB of node results, early results are still evicted and later edits run again. Balanced previews stay within that budget.
- [ ] Phone timing and memory with a full graph are untested. App versions before this change refuse projects with more than 256 nodes or 1,024 links.
- Full `npm run check` reported 3,278 passed, 2 skipped and zero failed. No Android package was built for this change.

### Items 01, 12, 13, 14 and 17

- [x] ~~G20.17 simulation takes.~~ The last 60 seconds go to IndexedDB in two-second chunks, up to 256 MiB. The oldest chunk goes first. Drag **Take** to look back, set **Start here** and **End here**, then keep that part as an animation. **Recover take** brings back a simulation that was cut off, on the same model only. MCP: `sculta_phys_sim_scrub`, `sculta_phys_sim_recover`, and `from` and `to` on `sculta_phys_sim_end`. If storage fails, the last eight seconds in memory still work and the status says why.
  - `node --test tests/gap20-take.test.mjs` (5) covers the minute, cutting, recovery, full storage, a missing chunk and the byte cap. `python tests/gap20-take-touch.py` records 65 s of cloth in Chromium at 390×844, looks back in 0.14 s, closes the page during a liquid run and recovers it.
  - A closed app loses up to the last two seconds. Rigged models have no take. The 300,000-triangle animation limit is unchanged, so long takes of detailed meshes play at a lower rate or must be cut shorter. The limit and the rate have changed since, see [items 18 to 27](#items-18-to-27). At this point the rate was still 12 fps (G20.18).
- [x] ~~G20.13 linked files.~~ **Export project with media** now also carries imported mesh resources and linked projects. **Check linked files** lists each as available, missing or changed. A project with a missing file is not exported. Files with mesh resources or linked projects use a new header (`SCPM2`) that older versions refuse. Others keep `SCPM1`.
  - `node --test tests/gap20-portable.test.mjs` and `python tests/gap20-portable.py`: a script that imports `cube.obj` was exported, opened on empty storage and built again. A deleted resource blocked the export and was named.
  - Opened `.scultacache` files, simulation takes and the origin of library copies are not project data and stay out. The 25 MiB limit applies to the whole file.
- [x] ~~G20.14 change records.~~ Every MCP edit returns `sceneChanges`: objects added, removed and changed with their fields, geometry cost, affected keyframes and other project data. A preview carries `sceneToken`. An edit with an old token is refused, and so is a reviewed edit when anything in the project changed meanwhile, not only the selected object.
  - `python tests/gap20-operations.py` compares these records with its own reading of the editor. All 53 edits it saw change the project were recorded, and no refused edit changed it. `node --test tests/gap20-changes.test.mjs` (2) checks each kind of change.
  - Exact effects are known after an edit. Before it, only transforms, selection and keyframe times are predicted; other previews still say Unverified. An edit in place that does not raise the buffer version is not seen.
- [x] ~~G20.12 frame time by part.~~ A scan draws the preview with geometry, rigs, maps or effects left out, waits for the GPU each time and reports the time saved. A difference within the noise gets no number. Shares overlap and need not add up. Undo history is memory only.
  - With 200 textured spheres in Chromium, geometry took 43.7 of 47.2 ms. The picture before and after measuring was identical. `node --test tests/gap20-frame-cost.test.mjs` (3), `python tests/gap20-touch.py`. SwiftShader, not a phone GPU. Driver memory stays an estimate.
- [x] G20.01 is closed by the control sweep below. The first sweep pressed 456 of 835 buttons and no sliders, lists or text fields.
- [ ] No Android package, emulator, phone or Studio check was made for these items.
- Full `npm run check` with FFMPEG set reported 3,290 passed, 1 skipped (needs a Luau interpreter) and zero failed.

### Items 18 to 27

All browser runs used Chromium at 390x844 with SwiftShader. Times are from this container, not a phone.

- [x] ~~G20.18 capture rate.~~ **Recorded pictures a second** offers 12, 24, 30 and 60. The solver step does not depend on it, and the preview follows the clock with at most two steps per picture.
  - `node --test tests/model-sim.test.mjs`: at each rate a 2 s fall has every picture within 1/60 s of its time, ends exactly at 2 s, and ends in the same shape. `python tests/gap20-film-touch.py` kept 241 pictures at 60 fps. A slow renderer previews in slow motion, never too fast.
- [x] ~~G20.19 simulation geometry.~~ The film limit is now bytes (16 MiB of new data, 64 MiB in memory), not 300,000 triangles. Pictures share their index and UV data. Simulation accepts 800,000 source triangles, before 200,000.
  - A 312,480-triangle sphere falls like its 3,968-triangle copy: the corners of the bounds differ by less than 0.04 on a radius of 1. Start took 1.2 s, one shown picture 80 ms; at 638,400 triangles 2.5 s and 195 ms.
  - A 60 fps film of 494,000 triangles draws 2,722 at a time, because waiting pictures are skipped. The project scene was 6.6 MB, and reopening gave the right picture at three times.
- [x] ~~G20.20 flipbook duration.~~ Up to 6,000 frames. A stroke that many frames share is stored once. Only frames near the visible part of the strip have a button. A **Frame** slider jumps anywhere, and Play starts at the current frame.
  - 3,600 frames of 24 drawings pack to under 200 KB, against more than 5 MB unpacked. `python tests/gap20-flipbook-touch.py`: median seek 9 ms with 3,600 frames and 10 ms with 300.
- [x] ~~G20.21 flipbook layers.~~ Up to 12 named layers that can be moved, hidden and removed. Files with back, middle and front open with the same drawing order and the same depth in the scene. Pixel checks cover which layer hides which.
- [x] ~~G20.22 flipbook audio tracks.~~ Up to 12 sounds marked dialogue, effects or ambience, each with start, trim, level and mute. The waveform sits under the frame ticks and can be dragged. Frame sounds have their own level.
- [x] ~~G20.23 flipbook audio duration.~~ Up to 10 minutes per sound and 15 minutes together. The project keeps the picked file as it was. Playback and export use one stereo 48 kHz mixer that works in blocks.
  - After a seek to 79 s, the beep at 80 s was scheduled at 80.00002 s and pictures stayed within half a frame. In a 120 s video read by FFmpeg, all six beeps were at the time of their picture, and a 12 kHz tone survived.
  - Sounds share 9 MB of the 25 MiB project. A larger file is kept in mono at the best rate that fits, and the app says so. The mix is made in blocks, but each file is decoded whole: about 115 MB for 10 stereo minutes, twice that while reading.
- [x] ~~G20.24 Quick Motion library.~~ The six loops are unchanged. Nod, wobble, orbit and heartbeat are new, with 10 presets, a live preview, and presets of your own.
- [x] ~~G20.25 single-bone motion.~~ A motion can move one bone of a rig. Moving the whole part is refused while the character already has such a track.
- [x] ~~G20.26 ragdoll limbs.~~ Up to 96 limbs, before 40. Short bones join into one limb, so none disappear without a word. The solver takes smaller steps when joints drift more than 0.03 in solver units.
- [x] ~~G20.27 ragdoll duration.~~ Falls last up to 60 s and take over the speed of a running animation. Falls, breaks and kept simulations now save themselves, so a restart brings them back. Before, a restart could lose them.
  - `node --test tests/ragdoll-sim.test.mjs tests/fifteen-tools.test.mjs`, `python tests/ragdoll-touch.py`, `python tests/fifteen-tools-touch.py`.
- [ ] App versions before this change refuse projects with a flipbook. A scene takes at most 300 different drawings, and a phone saves files up to 25 MB, so long GIFs may not fit.
- [ ] No Android package, emulator, phone or Studio check was made for these items. Phone memory for long sounds and films is untested.
- Full `npm run check` with FFMPEG set reported 3,297 passed, 1 skipped (needs a Luau interpreter) and zero failed.

### G20.01 control sweep

`python tests/gap20-buttons.py report.json` presses every button and changes every field of the 390 x 844 editor. A locked control is reached through the control that unlocks it, up to five steps deep, or through a prepared situation such as an unwrapped mesh, a cage, a fitted human face, keys, a flipbook with sound, an add-on or an AI edit waiting for approval. The sweep takes about twenty minutes on four cores.

| Result | Buttons | Fields |
|---|---:|---:|
| Total | 838 | 1,017 |
| Used live | 763 | 928 |
| Not reached | 75 | 89 |

- [x] No control threw an error or left the page in the final run.
- [x] Fixed: 29 face sliders showed before **Add more expressions** and threw an error when moved. A layout rule overrode the `hidden` attribute there and on two other controls. One global rule in `styles.css` now keeps hidden elements hidden. `tests/person-face-touch.py` fails without it.
- [x] Fixed: **Run queue**, **Resume queue**, **Play sequence** and **Delete asset** did nothing and said nothing when empty. They now say what is missing.
- [x] Two buttons stay silent because there is nothing to clear or cancel: **Clear** in Sketch and **Cancel** in the file scene picker.
- [x] 46 fields were changed but not read during the sweep. Their readers were found in the source: they run with a following button, a file or a worker.
- [x] The AI audit covers 262 operations: no refused edit changed the project and every change was in its receipt. Ten edits were not run because they need a worker, a job or a file.
- [x] `scripts/gap20-audit.mjs` maps all 262 operations and 1,885 controls to an implementation, with none unresolved.
- [ ] Of the 164 controls not reached, 92 are named in another test. These 72 have no test: 10 smile, blink, brow and cheek bone sliders; 17 reconstruction, texture and review controls that need an AI worker result; 5 cage tools that need a source rig, UVs or damaged winding; 7 cancel or stop buttons that need a running job; and 33 others that need an earlier result, a second page or an add-on with extra parts.
- [ ] A visible reaction does not prove a correct result. No Android package, phone or Studio check was made.

## G20.34 to G20.38 people

Sampled the eight ready-made people and 40 random ones. Regressions are in `tests/gap20-people.test.mjs`.

- [x] **34 Characters.** Reviewed 12 people under one light: whole body and face for all, hands and feet for six, hair from the back and side for four. Fixed: on masculine and neutral figures the front of a skirt hung up to 17 cm lower than the rest. Five hem points hang 23 cm below one small triangle at the crotch and were scaled with it. Points far from their triangle now follow its size less. The worst uneven hem in 40 people is 6 cm.
- [x] **35 Muscles.** Body volume stays within about 2% in most poses; bending the trunk 40 degrees loses 2.9 to 4.1%. With muscles on, a bent upper arm gains 2.1 to 4.3% girth instead of losing 3.9 to 6.9%. Skin outside the muscle patches does not move. Skin slides at most 14 mm at the elbow, 12 mm at the shoulder and 5 mm at the hip and knee.
- [x] **36 Hair.** Spring motion under nods, shakes and turns leaves at most 1.2% of hair points over 5 mm under the skin, except a braid or long hair in a hard shake (up to 2.7%). Guide editing keeps roots and lengths (`tests/hair.test.mjs`). No hairline gap was seen in the sheets; this was a visual check, not a measurement.
- [x] **37 Clothing.** Fixed: sweater, jacket and suit jacket left a small island of skin in the armpit that came through with raised arms. Skin ringed by covered skin is now left out too. All 24 garments are closed, with no seam gap when bent. 81 random people standing show no skin through clothes. At normal walking speed 3 hem points of a skirt enter the legs (9 mm); at double speed 7 do (16 mm).
- [x] **38 Rigging.** The bind error is zero and rest shift under 0.001 mm for all eight people, before and after reopening. Inverse binds, corrective bones and corrected poses are the same after reopening. Switching between IK and FK without partial influence is covered by `tests/ik.test.mjs`.
- [ ] With arms straight up, the back of a jacket sleeve folds into rough splinters. In a deep squat, skirts and long jackets do not drape over the thighs. Torn clothes keep the skin behind them, so it can come through at a bent knee.
- [ ] A switch at partial IK influence was not measured. Clothes were not tried with running motion, because the app has no run preset. No phone or Studio check was made.

## G20.39 to G20.42 and G20.45 motion and physics

Regressions are in `tests/gap20-motion.test.mjs` and `tests/gap6-nla-graph-touch.py`. Each repair's test fails without it.

- [x] **39 Animation.** Fixed: with looping off, an event between the last tick and the end of the clip was never announced, because the last tick arrives already stopped. Fixed: a time under 0.0001 ms before a split showed the rest pose, a possible one-frame flash. Splits outside a fade match the uncut strip; a split inside a fade is refused. Trimming a strip that another fades over leaves a jump, as the edit asks. Dragging the time slider stops playback first, so scrubbing back announces nothing. A voice guide is set right again when it is 0.12 s off; this was read in the code, not measured.
- [x] **40 Lip synchronization.** Three separate sources: "New clip from volume" follows loudness only, imported cues come from Rhubarb run on a computer, and the app itself does not recognize phonemes. Against 12 labeled takes from the flite synthesizer, made with Rhubarb 1.14.0 and the transcript, the finished mouth curves close during 38 of 56 P, B and M sounds, and within 60 ms of 50. Open vowels average 0.61 open against 0.29 for closed consonants. The curves fit best 30 ms ahead of the sound. No code was changed.
- [x] **41 Motion capture.** Z-up files, centimetres, missing joints, gaps, spikes and mapping overrides pass their existing tests. Foot contacts were found and held without drift on four bodies from 0.5 to 2.4 m tall with legs 0.6 to 1.4 times the usual length. No code was changed.
- [x] **42 Procedural animation.** Planted feet do not drift on flat ground, slopes to 25 degrees or stairs. Stride is 0.82 m at 0.8 m/s and 1.17 m at 1.4 m/s. Fixed on steep stairs: a standing foot could be up to 16 to 19 cm inside a step, and the hips fell a whole step in two frames. On 18 by 28 cm stairs at 0.8 m/s the fastest hip movement went from 1.8 to 0.9 m/s going up and from 3.5 to 1.3 m/s going down. Balance was measured as hips no more than 38 cm past the standing feet, before the repair.
- [x] **45 Physics.** Fixed in the Jolt replay: a ball at 200 m/s passed through a 10 cm wall, and one at 20 m/s went partly in; both now stop at its face up to 400 m/s. Fixed: small round bodies rested up to 16 mm inside the floor, now 2 mm. Free fall for one second is within 3 mm of the exact height. Eight stacked boxes settle 7 mm and drift 22 mm sideways. Torn cloth in five fabrics keeps a valid mesh and tears the same way twice. Cape bakes are made again when the pose, shape, collider, solver or settings change, by reading the key. Solver convergence is in `scripts/measure-cloth.mjs`.
- [x] Stair feet, second pass: no heel, ball, toe tip or shin enters a step by more than 2 cm in 189 runs: nine stair shapes to 20 by 25 cm up and down, seven speeds from 0.3 to 1.4 m/s, three starts, sampled 120 times a second. A foot could change its foothold in the last frame before landing, and the clearance check bent the toes with the foot, which made it hop at lift-off. Up a step the foot now rises before it goes forward, and down a step it goes forward before it sinks. The fastest vertical foot movement on these stairs is about 5 m/s, down from over 20, and on a 25 degree climb at 0.8 m/s it is 1.6 m/s, down from 8.5.
- [ ] On 30 by 30 cm stairs at 1.4 m/s or faster the shins still cut a step, by up to 16 cm.
- [ ] The labeled speech is synthetic. No recorded human speech, phone or Studio check was made. Saved physics replays keep their old result until they are run again, and a new run can differ slightly.

## G20.50 to G20.60 independent verification and release

Everything here ran in a Linux container. No phone, Roblox Studio, AI model or public deployment was used, so items that need them stay open.

- [ ] **50 Physical performance.** Not run. It needs the Tecno phone and the owner's go-ahead.
- [ ] **51 Input, partial.** `tests/gap17-stylus-touch.py` passes in mobile Chromium: a pen wins over a finger, the resting palm is rejected, and a cancel ends the stroke cleanly. Pen pressure and hover from real hardware, and a mouse on Android, were not checked.
- [ ] **52 Accessibility, partial.** `tests/gap20-52-accessibility.py` opens every tool at 390 by 844 (1,936 controls) and passes: every control has a name, every tap area is at least 24 px, no text is cut and nothing pushes the page sideways at 100% and 200% text, and the first 60 keyboard stops are visible with a focus ring. Fixed for this: 14 unlabeled groups and the camera toolbar, physics, scene list and effect buttons that cut their text, sculpt number fields wider than the page, one small checkbox, and six controls without a focus ring. axe-core finds no contrast failure, but could not decide 10 places. Small node sockets, node headings and the "Inspect geometry" button are excluded from the cut-text check. TalkBack, real Android font scaling and a full review of drag-only gestures were not done.
- [ ] **53 Studio, 54 Learned 3D, 55 Learned texture.** Not run. They need Roblox Studio and an AI worker with a chosen model.
- [ ] **56 Worker deployment, partial.** On this machine, as a normal user with real bubblewrap: a hostile probe could not escape, and cancel and timeout killed every child process (`tests/gap14-sandbox-live.py`, 3 of 3). `gap14-sandbox.py` (9) and `gap14-security-deploy.py` (11, real server behind TLS on loopback) pass. As root the process limit does not apply, so the worker must not run as root. No real deployment or model was tested.
- [ ] **57 Cloud synchronization, partial.** The localhost host passes its tests for permissions, revoked access, conflicts, crash recovery and offline queues. New: a copied data folder restores on another host, access revoked before the copy stays revoked, and a client that is ahead of the restored copy is refused. There is no production service or login to test.
- [ ] **58 Video encoding.** Not run. AVC/AAC encoding needs a physical Android device.
- [ ] **59 Visual review, partial.** Ten matched scenes, 80 by 60, Sculta at 128 samples against Blender 5.1.2 Cycles at 512. See `docs/gap20-evidence/blender-comparison.png`; the third picture of each set is the difference times four.
  - The old comparison script was wrong: it rolled Blender's camera by 180 degrees and left out sun lights, fog and lens blur. It is fixed.
  - Fixed in Sculta: matte surfaces lost light at low view angles. A gray floor under an even white sky returned 0.33 where Blender returns 0.55; now 0.54. All ten scenes were 3 to 11% too dark.
  - Fixed in Sculta: the back of an opaque sheet, such as a leaf, reflected like the inside of glass and looked gray.
  - Mean brightness now differs from Blender by -1.1% to +0.9%, with correlation 0.9975 or higher on 5 by 5 averages.
  - Unresolved: Sculta is noisier than Cycles at equal samples. Sculta's skin scattering has no match in the script, so the skin scenes compare plain skin color only. Point, spot and area lights, textures, hair and full characters were not compared. No specialist tool other than Blender was used.
- [ ] **60 Release gate, partial.** Debug and release build with Android build-tools 35.0.0. 31 Java unit tests pass. Both APKs pass `zipalign -c -P 16 4`, open `dev.sculta.mobile.MainActivity`, and hold all 827 assets, byte for byte the same as the source tree. The debug APK has a valid v2 signature. The release APK is unsigned because no key is available here. No earlier signed APK or GitHub release exists to test an upgrade against; the version is still 0.4.3 (7), so raise the code before the next release. The APK was not installed on a device.

Full check on the merged branch: 3,340 pass, 0 fail, 1 skipped (Luau is not installed).

### First phone report: voxel remesh refused the bundled Castle

The debug APK started on the owner's phone. Voxel remesh stopped with "non-manifold result" (1,177 open edges) on the library Castle at 128 cells.

- [x] Cause: Standard remesh accepted closed, single-piece solids only. At 64 cells, 5 of the 58 library models passed (first mesh of each).
- [x] Fixed: `remesh-close.mjs` rebuilds open, overlapping or loose shells as closed solids when the direct route fails. All 58 pass at 64 cells. Castle passes at 40, 64, 96 and 128 cells; at 128 it is thinned from 92,636 to 80,000 triangles.
- [x] `tests/remesh.test.mjs` covers an open box, loose blocks, a bent sheet, Castle and the fridge. `tests/remesh-open-touch.py` adds Castle, previews at 128, applies and undoes by touch.
- [ ] At 128 cells some models still need more than 80,000 triangles and are refused with advice to use a coarser grid. Parts thinner than about one cell, such as Castle's flags, vanish or leave small loose bits. Colors that come from a texture are lost, as before.
- [ ] The fixed build has not been run on the phone.

### AI access to every panel

Paired AI agents had 262 tools, but the inventory counted 1,797 of 1,886 controls as unsupported.

- [x] Added `sculta_controls`, `sculta_control_use` and `sculta_canvas_view` (265 tools). In a fresh project they reach 1,311 controls in 137 panels. More appear when a panel or dialog creates them.
- [x] Uses pass the existing gate: read-only refusal, phone review that names the control, scene token, project rollback.
- [x] Kept out: AI access and pairing, passwords and tokens, file pickers, add-ons, collaboration and online library, worker consent, and permanent deletion of saved items. `tests/control-tools-touch.py` checks the listing and guessed ids.
- [x] In Chromium, tool calls alone added a video clip to the timeline, masked it, viewed it and tracked it over 31 frames.
- [ ] Rollback restores the project, not app settings changed through a control.
- [ ] Not tried by a real AI agent through the relay, nor on a phone. Dragging on a canvas is not offered.

### Guide for AI agents

- [x] `SCULTA_GUIDE` names `sculta_controls`, `sculta_control_use` and `sculta_canvas_view` as the main tools (find, do, see), with examples and limits. The relay sends it as MCP `instructions` and in the pairing reply; the phone sends it from `sculta_controls` and `sculta_capabilities` and shows it under Connect an AI. A test keeps both copies equal.
- [x] The three tools moved next to `sculta_capabilities`, near the top of the list.
- [ ] Some AI apps ignore `instructions`. Not tried with a real agent.
