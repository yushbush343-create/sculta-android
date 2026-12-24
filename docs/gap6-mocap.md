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

* **FBX** (round 1) was rejected on the device; see Round 2. **C3D** is rejected: it holds markers, and marker solving is not implemented. ASCII FBX is rejected.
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

## Round 2

| Gap | State | What changed |
| --- | --- | --- |
| G6.17 toe locking, thresholds | Done on desktop | A toe bone under a foot gets its own contacts and wins over the ankle, so the toe holds while the heel lifts. Contact height, speed and shortest duration are panel fields. A foot with no contacts now says how long it stayed inside the limits. |
| G6.15 twist, saved map | Done on desktop | Unmapped bones named twist/roll that are children of an upper arm, forearm, thigh or shin take a share by position along the segment. Hand corrections are stored in `mesh.userData.scultaBoneMap`, travel with the project and can be cleared. |
| G6.16 trajectory editing | Done on desktop | `motion-path.mjs`: top view with five draggable points, typed offsets, length and direction. Applied before foot lock; only the difference moves the hips. |
| G6.14 dropout detection | Partial | `motion-dropout.mjs` finds leap-and-return and freeze-then-catch-up runs per bone. One accuracy target is not met (below). |
| G6.18 morphed export | Done on desktop | Editor export of a rigged character with a face shape matches the live editor within 1e-7 units (three.js) and 4.9e-7 (Blender 5.3.1). |
| G6.13 on-device FBX | Done on desktop | three.js r180 `FBXLoader` (MIT, the pinned dependency) plus fflate 0.8.2 (MIT). Needs `scripts/prepare-engine.sh` to be re-run. |

**Left foot with zero contacts.** The synthetic walk bends both knees with the same phase while the hips are opposite, so the left ankle is inside the default limits (5% of height, 0.5 heights/s) for only 0.07 s, under the 0.1 s minimum. The detector was right for those limits. At 0.7 heights/s both feet get contacts and planted drift stays within 0.2% of height. The fixture and defaults are unchanged.

**Unmet target.** After repairing an 8-key frozen thigh (0.3 of the stride) the worst joint is 0.01017 units from the reference, against a target of 0.01 set before implementation; angle error is 0.61° (target 1°). The test is kept as `todo`, not loosened. Third-order end slopes (0.0129) and a quintic (0.0116) did worse and were reverted.

Evidence: `node --test tests/gap6-mocap.test.mjs` (24 pass, 1 todo); `python3 tests/gap6-mocap-touch.py`; `python3 tests/gap6-mocap-morph-touch.py <python-with-bpy>`. Blender came from `pip install bpy` (5.3.1). `gap6-walk.fbx` and `gap6-walk-fbx.json` were written by that Blender from the synthetic BVH.

Limits:

* FBX is motion only and needs a rigged character. Tested with one Blender-written binary 7400 file; ASCII, other writers and Z-up files are untested. The panel's up-axis choice does not apply to FBX. The 25 MiB limit does not bound decompressed size.
* Dropout detection misses a dropout that runs to the last key, one longer than 0.5 s, a freeze under three keys and noisy "frozen" values that are not exactly equal. A real instantaneous pop and return would be flagged, so it is off by default and lists what it changed.
* Twist bones nested under other twist bones are not handled.
* Saved corrections are keyed by source bone name and do not join undo history.
* BVH root position channels are added to the root `OFFSET` (the three.js convention). Blender treats them as absolute: a BVH with a non-zero root offset imports raised by that offset. Retargeting cancels it; the joint-marker import does not.
* Not verified: physical phone, Android file picker, APK build, Roblox Studio.

## Round 4

* **G6.14.** The round 2 "unmet target" no longer applies: the least-jerk fill gives 0.00118 units on that fixture (target 0.01), 0.0018 at worst for an 8-key thigh hole anywhere in the stride, and 0.53° at worst with ±0.1° noise. The `todo` marker is gone. The phase keeps the detection limits listed above.
* **G6.17 foot-leaving fix.** Blending around a contact now fades the offset the joint had at that end of the contact, instead of aiming at the planted point, which dragged a leaving foot backwards. The new test fails without the fix (0.048 units pulled).
* **G6.15/17 rendered motion.** `python3 tests/gap6-mocap-video.py OUTPUT_DIR` renders the source, the retarget and the foot-locked retarget. Inspected: every fifth frame of the foot-locked clip, and frames 0–31 consecutively (side view) of both clips. Planted ankle drift is 0.0003 units locked against 0.048 unlocked; the mesh goes at most 0.0005 below the floor. No crossed or flipped limbs seen.
* **Seen and not fixed.** The knee flicks back and forth at toe-off. It is in the unlocked retarget too (largest frame-to-frame velocity change 0.084 units) and foot lock makes it larger (0.112, frame 3), holding the foot while the source has started to move. The trailing foot and shin look bent and pointed: the 17-bone rig has no toe bone and uses automatic weights.
* Real-time playback was not watched by a person, and the clip is synthetic, so G6.15 and G6.17 are still not accepted on real capture.

## Round 5

### G6.13: what complete needs, and where it stands

| Requirement | Evidence (`tests/gap6-mocap.test.mjs`) |
| --- | --- |
| Import BVH, glTF, GLB, binary FBX 7000–7700 | GLB and Blender-written FBX world-space comparisons; BVH joint, rate and duration test |
| Axes, units, frame rates, hierarchy | BVH up axis and scale (`bvh-motion.test.mjs`, panel fields); FBX axis settings and unit factor; 24, 60, 120 fps and long-clip resampling; glTF parent and cycle checks |
| Malformed files | Named cases, plus 60 truncated or bit-flipped copies each of BVH, GLB and FBX: each fails with a message or loads finite values. FBX arrays declaring over 128 MiB are refused before the loader inflates them |
| Report unsupported features | ASCII FBX, C3D, external buffers, Draco/meshopt, morph channels, cameras, extra takes; other extensions are told the supported four |
| Investigate C3D and other formats | Below |

**C3D: not imported.** The format ([user guide](https://www.c3d.org/docs/C3D_User_Guide.pdf)) stores 3D point trajectories and analog channels, not a bone hierarchy with rotations. Some labs also store computed angles as points, under their own names. Turning markers into a skeleton needs to know which marker sits where on the body, which differs between labs, and real labelled captures to validate a solver. The panel rejects `.c3d` and says to solve it to BVH first.

**Others, not imported:** TRC (markers, same problem), ASF/AMC (skeletal, superseded in practice by the BVH conversions of the same data), Collada and USD (general scene formats; export GLB), ASCII FBX (export binary).

The phase has implementation, wiring and desktop evidence. Picking these files through Android on a phone is not checked (user only).

### G6.14: what complete needs, and where it stands

| Requirement | Evidence |
| --- | --- |
| Noise filtering | ±1° noise on every bone: smoothing 1 leaves at most 0.75 of the RMS joint error |
| Spike removal | 0.5-unit hip spike removed to under 0.01 |
| Gap interpolation | Fill tests of rounds 1–4 |
| Resampling | New "Resample to fps" field. Downsampling fits the keys to all source samples; 30→15 fps stays within 0.01 units and 1°. The panel reports the measured error |
| Key reduction | Error reported against the reference |
| Dropout detection limits | A 1–8 key thigh freeze at every start leaves at most 0.02 units; 8 noisy (±0.1°) frozen keys are found and repaired within 2°; dropouts at either end or over the length limit are listed and left unchanged; no false positives on walks at four rates, three lengths and up to ±0.5° noise, nor on the six generated fixture motions |

The older limits "runs to the last key", "longer than 0.5 s", "under three keys" and "noisy frozen values" are replaced by these:

* A real instantaneous pop and return, or a real dead stop and restart between two samples, looks like a dropout. Automatic repair is off by default and lists what it changes.
* A leap to or from a perfectly still value at either end is reported even if it was intended.
* A noisy freeze is only found when the bone was moving clearly faster than a quarter of its median speed, and lasts three keys or more.
* Sweeps used one synthetic walk. Acceptance on real captured noise needs captures the user supplies.
