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
