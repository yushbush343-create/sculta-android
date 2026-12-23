# Gap 6 · Motion capture and interchange (G6.13–18)

## What works

In the Animate workspace, **Motion capture** loads BVH or GLB motion (or takes the selected scene clip) and applies it to the selected rigged character. The result is ordinary rig bone tracks, so playback, undo of the apply, project save/reopen and GLB export use the existing paths. A BVH imported while a rigged character is in the scene now goes to this panel instead of opening as joint markers. With no rigged character the old marker-scene import is unchanged.

Pipeline order: range repair, spike/smoothing filter, retarget, loop closure, foot lock, root travel, key reduction.

| Module | Role |
| --- | --- |
| `motion-import.mjs` | Format detection, glTF container checks, BVH/GLB → rig tracks |
| `motion-core.mjs` | World-space sampling and comparison |
| `motion-retarget.mjs` | Semantic bone roles, rest-pose alignment, hip-height scale, overrides |
| `motion-repair.mjs` | Range removal, cubic gap fill, filtering (via `motion-cleanup.mjs`), key reduction |
| `motion-root.mjs` | In-place, root-bone and trajectory modes, loop closure |
| `motion-feet.mjs` | Contact detection, two-bone IK lock, pelvis drop, slide metrics |
| `motion-export.mjs` | Rig tracks → glTF hierarchy and clip |
| `motion-studio.mjs` | Panel and pipeline |

`retarget.mjs` gained one option, `restAlign`. No new dependency. All fixtures are generated (`tests/fixtures/gap6-walk.bvh` comes from the generator in `tests/gap6-mocap.test.mjs`); no captured motion.

## Tolerances (fixed before implementation)

GLB round trip 1e-5 units and 0.05°; project JSON 1e-12; same-skeleton retarget 0.01°; aligned limb direction 0.1°; gap fill 0.01 units and 1° on a 1-unit sine; key reduction 0.001 units and 0.5° per local channel; loop ends 0.01° and 1e-6; planted-foot drift and ground height 0.2% of body height; skinned and morphed vertices 1e-5.

## Evidence

* `node --test tests/gap6-mocap.test.mjs`.
* `python3 tests/gap6-mocap-touch.py` (Chromium, 390×844, simulated touch): rig a mesh, import BVH, override one bone, apply with foot lock, GLB round trip, undo, save/reopen, identical GLB world transforms before and after reopen.

## Limits and open items

* **FBX** is identified and rejected on the device; use `scripts/gap6-fbx.py` on a computer. **C3D** is rejected: it holds markers, and marker solving is not implemented. ASCII FBX is rejected.
* glTF checks cover container, buffer, hierarchy and keyframe-count damage. They are not the Khronos validator.
* Morph animation is not transferred between characters. The morph/skin round-trip test uses three.js export directly, not the editor's export of a morphed character.
* Gaps are chosen by the user (BVH has no missing-sample marker); there is no automatic dropout detection.
* Twist is not distributed to twist bones. Fingers, tails and wings map only by identical names or by hand.
* Roles are recognised for Mixamo, CMU/Biovision and Sculta humanoid names. Quadrupeds need manual mapping and get no automatic foot lock unless their feet are named `foot.L/R`.
* Foot lock in the panel takes a flat or constant forward slope. Stair ground functions exist in the API only. Toes are not locked. Contacts depend on thresholds (5% height, half a body height per second), and the panel does not expose them.
* Run foot lock on travelling motion. In-place cycles slide by design.
* Trajectory scale/turn (`applyTrajectory`) has no panel control. Trajectories are not drawn or hand-editable.
* Loop closure matches pose, not velocity.
* Bone map overrides and the loaded source are not saved in the project. Long clips create many keys; turn on key reduction before saving, or the project may pass its size limit.
* Not verified: physical phone, Android file picker for these types, Blender cross-check, Roblox Studio.
