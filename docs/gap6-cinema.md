# Gap 6 · cinematics, animation LOD, MCP and Roblox preflight (cinema)

Covers G6.27 to G6.29. All three are **partial**: phone and Roblox Studio checks are open. No new dependency, asset or project version.

## G6.27 Camera sequences

`cinematic.mjs` holds the data: up to 16 cameras with timed keys (position, target, focal length, focus distance, easing), hard cuts between shots, straight or Catmull-Rom paths, audio offset and a chunked, cancellable per-frame bake. `cinematic-panel.mjs` adds "Camera sequence" to the animation panel: camera from view, keying, framing, cuts, 32-step undo, preview with an audio guide, animated PNG render and camera bake export.

* Focal length assumes a 24 mm tall sensor, so it sets the vertical field of view at any screen shape.
* Focus places the orbit target, which the existing studio render blur already uses. Blur is only visible in renders with Blur above 0, and the render "Focus" percentage scales it.
* Render uses the studio frame rate and 512 px, up to 240 frames. It has no sound.
* Audio itself is not saved in the project. Its name, offset and length are; reattach the file after reopening.
* The camera bake is JSON. It is not a GLB camera animation and Roblox does not import it.
* Keys are edited by time fields, not by dragging on a timeline. No camera path gizmo in the viewport.

## G6.28 Animation LOD

`animation-lod.mjs`, opt-in from the panel, not saved. During playback only, content covering under 25%, 10% or 4% of the viewport height is posed every 2nd, 4th or 8th frame; off-screen content every 8th, so it resumes on its own. Seeking, renders and exports are never reduced.

Desktop only, Node 22.24.0 Linux x64 on two shared cores, `node scripts/gap6-lod.mjs`, 64 bones with 65 keys each: rig sampling took about 4.2 to 6.8 ms per frame without LOD and 1.1 to 2.1 ms per frame at a far view with it (30 of 120 frames posed). Near views pose every frame; one noisy run read 8.5 ms with LOD against 5.2 ms without, and a separate timing of the bounds measurement was 0.14 ms, taken every eighth frame. This times sampling only, not skinning or drawing.

Cancellation covers the camera bake and the existing render dialog. **Not done:** new cache budgets, worker or off-thread posing, adaptive preview changes, memory and thermal tests. Observed while measuring: `sampleRigPose` validates and re-sorts every track on every call, which is the likely bulk of the per-frame cost.

## G6.29 MCP, persistence and Roblox preflight

Four tools: `sculta_cinematic_inspect`, `sculta_cinematic_set` (phone review and rollback), `sculta_cinematic_bake` (12,000 frames at most) and `sculta_roblox_animation_preflight`. The sequence is saved as the optional `cinematic` field of a v5 project. Older builds drop that field.

Skeletal export baking is the existing Studio GLB and binary FBX path; it was not changed. The preflight (`roblox-animation.mjs`) is a separate check and does not block export.

Roblox documentation read on 2026-12-23:

* [Modeling specifications](https://create.roblox.com/docs/art/modeling/specifications): one animation track per exported file, frozen joints, root at the origin, at most 4 influences, 20,000 triangles per mesh.
* [Avatar animations from Maya](https://create.roblox.com/docs/art/characters/export-avatar-animations-from-maya): R15 joint names, FBX, avatar animations cannot move the character.
* [Animation Editor](https://create.roblox.com/docs/animation/editor): 30 frames per second by default.
* [Pose](https://create.roblox.com/docs/reference/engine/classes/Pose): a CFrame matched by part name, so no scale.

No official maximum clip length or keyframe count was found on those pages, so none is enforced. **Open:** actual Studio import and playback.

## Evidence

* `node --test tests/gap6-cinema.test.mjs`: 13 tests. Camera math tolerance 1e-9, set before implementation.
* `python3 tests/gap6-cinema-touch.py`: Chromium 390×844 with touch. Cuts, undo, invalid input, save during preview, bake, a 25-frame render whose pixels change at the cut, Roblox check, project reopen, WAV attach, MCP read and approved removal. Audio output and LOD smoothness were not heard or seen by a person.
* `npm run check` with the wiring commit applied: 1377/1377, 0 skipped.

## Round 2

Replaces the matching limits above. No new dependency or project version.

**G6.27.** Attached audio (file up to 3 MiB, 2 minutes) is now stored as base64 in `cinematic.audio.data`, so it survives checkpoints and project files. "Render sequence" writes a Motion JPEG AVI with 24 kHz stereo PCM when audio is stored (existing `avi.mjs` and `audio-core.mjs`), else the silent animated PNG; both stop at 240 frames or 25 MiB. A drag strip retimes the selected camera's keys and the cuts. "Show this camera's path" draws it in the viewport (renders and model exports leave it out; a PNG viewport capture does not). "Export camera GLB" writes one baked camera that follows the shots. A cut is two keys 1 ms apart. glTF cannot animate field of view, so the camera holds the first one and per-key focal lengths are in node extras. MCP replies and bakes omit the audio bytes; an edit that echoes the same audio keeps them.

**G6.28.** `sampleRigPose` no longer validates, sorts and compiles every track on each call. Compiled copies are cached by track object, least recently used first out above 100,000 keyframes, so tracks must be replaced rather than edited in place (a new keyframe array, length, step or ID is detected; editing inside a keyframe is not). No production caller edits in place. Camera undo now also drops old entries once they hold more than 8 MiB of distinct audio.

Sampling only, median of 7 runs of 60 frames, old and new module in one process, Node 22.24.0 x64 on 2 shared cores (two separate invocations):

| Bones × keys | Before, ms/frame | After, ms/frame |
|---|---|---|
| 64 × 65 | 5.77, 2.30 | 0.106, 0.041 |
| 64 × 600 | 75.9, 93.7 | 0.155, 0.098 |
| 24 × 65 | 0.70, 2.32 | 0.013, 0.016 |

The machine was noisy. These are not phone timings.

**G6.29.** `tests/gap6-cinema-studio.py` checks the Studio GLB written through the interface for a generated skinned fixture: one animation (the selected clip, or the one on screen for "All clips"), unchanged joint names and rotation values, one joint set per vertex; the binary FBX carries only the selected clip name. It also checks MCP argument rejection, a declined edit, an approved edit and its rollback. The FBX content was not parsed further and nothing was imported into Studio.

**Still open.** Studio import and playback; anything on a phone (LOD smoothness, audio output, AVI playback, dragging by finger, memory, thermals); off-thread posing and adaptive preview. Headless Chromium drops the first click after an injected touch drag, also on a bare page, so the browser tests spend one tap after each drag.

## Round 3

Where this differs from the text above, this is current. **G6.28 stays partial** (no phone, memory or thermal run on a device). **G6.30 stays open**: one desktop fixture exists. No new dependency or project version.

### G6.28

**Off-thread.** The camera GLB is now written by `cinematic-worker.mjs`. `python3 scripts/gap6-cinema-worker.py` (600 s at 60 fps, desktop Chromium, loaded 2-core machine, 3 runs): longest page stall 122–163 ms on the page thread, 7–21 ms with the worker; total time rose from 138–175 ms to 230–496 ms. The camera bake already yields every 120 frames and stays on the page. Not moved, because they belong to other modules: `proceduralMotion` for 60 s took 0.36–0.67 s and `secondaryMotion` (spring bake) for 60 s took 1.6 s in one Node run on a Hound, both synchronous. They are the better candidates for a worker.

**Adaptive preview.** If the performance profile has Adaptive on, playback (timeline or camera preview) that keeps running over 1.25× the target frame time drops to the same 75% resolution as touch navigation, until playback stops. Shadows stay as they were.

**Long rigs.** Round 2's pose cache recompiled every track on every frame once one rig held over 100,000 keys (measured 431 ms per frame for 24 bones × 5000 keys, 1218 ms for 64 × 5000). Tracks of the last four poses are now never evicted: 0.13 and 2.0 ms per frame. The price is memory above the budget, see below. More than four such rigs in one frame recompile again.

**Memory**, `node --expose-gc scripts/gap6-cinema-memory.mjs`, Node 22.24.0 x64, growth of heap and array buffers while the result is held:

| Case | Retained MB | Time ms |
|---|---|---|
| Sequence, 16 cameras × 256 keys | 0.9 | 13 |
| 32 undo steps of it | 25.2 | 99 |
| Camera bake, 600 s at 60 fps (5.7 MB of JSON) | 11.2 | 489 |
| Camera GLB of the same (1.2 MB file) | 1.5 | 474 |
| Render soundtrack, 240 frames at 12 fps | 1.9 | 112 |
| Compiled pose cache, 24 bones × 300 keys | 2.4 | 33 |
| Compiled pose cache, 24 × 5000 | 39.4 | 219 |
| Compiled pose cache, 64 × 5000 | 105 | 443 |

These are retained sizes, not peaks. No browser or device memory was measured.

**Audio limits** (3 MiB, 2 minutes, undo's 8 MiB of audio and 32 steps) moved to `cinematic.mjs` and have direct tests; the touch test also refuses an oversized and an overlong file through the interface.

### G6.30 fixture

`SCULTA_OUT=dir python3 tests/gap6-cinema-scene.py`: generated character with a fitted face, 4 s procedural walk, speech performance from hand-written cues, a tone as audio guide, two cameras with a cut at 2 s; preview, AVI render, project reopen, preview again. It asserts the walk, mouth changes, which shot the camera is in, and the resolution drop and restore. It writes `gap6-scene.json` with frame times, two screenshots and the AVI.

One run, SwiftShader, 390×844, load average about 12 on 2 cores: preview interval p50 200 ms, p95 267–283 ms, max 333 ms; posing p50 5.6 ms; waiting for the software GPU p50 151–153 ms; render 389 ms per frame (49 frames). These say nothing about a phone's frame rate. Headless Chromium queues GPU work without bound here (a one-pixel readback after 1.5 s idle blocked 12–24 s), so the fixture syncs every frame.

Still missing for G6.30: the other scenes (realistic human, horror creature, quadruped, mechanical rig), APK, target phone, Studio.

## Round 4

Verification only; no code change. No cinematic defect was found. All desktop Chromium with software GL, 2026-12-24:

* `node --test tests/gap6-cinema*.test.mjs`: 30 pass, 0 fail.
* `tests/gap6-cinema-scene.py`, `gap6-cinema-touch.py`, `gap6-cinema-studio.py` and `scripts/gap6-cinema-worker.py`: passed. Longest stall with the worker 27–31 ms, without it 215–625 ms (3 runs).
* Fixture AVI, looked at frame by frame: 49 frames, the walk plays, the cut lands on frame 24 (2 s), no editor overlay. Audio is 4.083 s like the video, with silence exactly on the X and A cues. Preview p50 167–200 ms, render 490 ms per frame.
* Seen, not fixed (face and character modules, not this one): open mouth shapes show dark gaps and only a few visible teeth, in the preview and the render (frames 31, 37, 38).

### G6.30 items that only a physical phone can settle

* The APK installing and running the scene in its WebView (building the APK itself needs no phone).
* Preview frame rate, and whether adaptive preview and animation LOD look acceptable.
* Peak memory, long-session stability, heat and throttling.
* Hearing the audio guide in sync with the mouth, and playing the AVI in a phone player.
* Finger dragging on the timing strip, the audio file picker and saving exports through Android.
* The camera GLB worker inside the Android WebView.

Roblox Studio import and playback need Studio, not a phone. The human, creature, quadruped and mechanical rig scenes are still unbuilt; those can be built on desktop.

## Round 5 · G6.21 (reassigned)

G6.21 asks for look-at, aim, reach, balance, terrain adaptation and constraint-aware IK on the Gap 5 solvers. Look, aim, reach, balance, terrain and constraints existed; this adds what was listed as open. Where this differs from `gap6-procedural.md` on obstacles, this is current. No new dependency.

* **Path finding.** `procedural-path.mjs`: obstacles are convex outlines from mesh vertices (turned walls no longer block their axis box), with a shortest route over their corners, so dead ends are walked round or out of. A closed room still stops the walk. Nothing in the way leaves the walk exactly as asked.
* **Moving characters.** `procedural-blockers.mjs` samples other rigged characters and moving meshes over the clip. A character that stands still is an obstacle; a walking one is steered round or waited for. When it cannot be avoided, the panel says so.
* **Reach and aim defect, found by the rendered check.** On the generated person the hand missed by 8–12 % of leg height: the collarbone lift follower moves the shoulder and the planner did not know it. Targets are now also solved after the hips are placed, not before.
* **Tolerances** (set first): 0.15 m from still obstacles, 0.3 m from a moving body's edge, look and aim 2°, reach 1 % of leg height, balance at least 2 cm.
* **Evidence.** `node --test tests/gap6-g621-*.test.mjs tests/procedural-*.test.mjs`; `python3 tests/gap6-g621-render.py` (desktop Chromium, stills looked at): look 0.000°, reach 0.002 % of leg height, aim 0.000°, balance 13 cm, wall 0.37 m, block 0.50 m; `python3 tests/procedural-touch.py`. A one-off run of 150 random layouts of turned walls all got past, never nearer than the body half-width (0.27 m).

Limits: a single L- or U-shaped mesh counts as its convex outline; other characters are circles; prediction is 2 s of their baked keys, so a much faster mover can still hit; arms and tail are not checked against obstacles; anchors on turning paths are approximate; "another character" was tested with stand-ins in Node, not two characters in the app. Only judging the motion by eye at playback speed and on a phone is left to a person.
