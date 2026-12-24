# Gap 6 · studio (round 4)

## Project size of baked takes

Tolerances, set before implementing (saved and reopened against the in-memory take):

* Key count, key times, Bézier handles and the stepped flag: exact.
* Each position, quaternion and scale component: within 1e-8 (absolute, scene units).
* Sampled pose between keys: rotation within 1e-6 radians, position and scale within 1e-6.
* Saving a reopened project again gives identical bytes.
* Fixture: 60 bones × 60 s at 30 fps must pack below 10 MiB. Old projects load to the same values as before.

Result: the fixture packed to 18,432,420 bytes before and 6,448,336 after (6.15 MiB of 25). Each rig track in package metadata stores one array per channel, rounded to 8 decimals, with a constant channel stored once (`rig-key-pack.mjs`). Keys are not reduced or resampled. Plain JSON projects and older packages load as before. A build without this change refuses a new package's rig keys rather than opening it with the motion missing, including packages with short rigs.

Still over budget: the v1 animation file (`animation-document.mjs`, owned by `graph`) caps bone keys at 100,000, and this take has 108,060, so it cannot be saved there.

## G6.29 Roblox and MCP

Tolerances for the exported file, set before the check was written: read back at each 30 fps frame, joint rotation within 0.01 degrees and position within 1e-4 m.

Sources, read 2026-12-24 under `https://create.roblox.com/docs/`:

| Limit | Page | Automated check |
|---|---|---|
| One animation per exported file | `art/modeling/specifications` | Preflight error; FBX read-back; MCP `sculta_export` now takes `clip` |
| R15 joint names; avatar animations cannot move the character | `art/characters/export-avatar-animations-from-maya` | Preflight errors; FBX read-back keeps names |
| Editor timeline runs at 30 fps | `animation/editor` | Preflight warning; FBX read-back at 30 fps frames |
| Pack clip at most 10 s; no part over 1.5 studs from its start | `avatar/animation-packs` | Preflight warning (avatar kind) |
| Only `LowerTorso` changes position in a pack clip | `marketplace/validation-system` | Preflight warning (avatar kind) |
| 4 influences per vertex, 20,000 triangles per mesh, frozen bind pose | `art/modeling/specifications` | Existing export preflight and `sculta_rig_roblox_audit`; not re-tested here |

The pack page gives distances in studs; the check assumes 1 stud = 0.28 m, as Sculta's R15 starter does. `validation-system` also limits speed, rotation and bounds without publishing numbers, so those are not checked. Pack clips must also loop and be a `CurveAnimation`; both are set in Studio. The Open Cloud 20 MB limit (`cloud/guides/usage-assets`) applies to uploads Sculta does not make.

Limits of Sculta's own that affect this:

* Binary FBX holds 500,000 animation keys and 25 MiB (round 5; before, 180,000, which stopped a 60-bone take at about 33 s).
* `sculta_export` returns at most 4 MiB, and `sculta_keyframe` accepts times up to 30 s.
* The "Roblox Studio checks" export writes GLB. The Animation Editor imports FBX files, so use Binary FBX for the steps below.

### Studio import: open, not run here

Needs Roblox Studio on a computer. In Sculta:

1. Create an R15 starter (Blocky character), key a short wave of one arm and the head, about 2 s, without moving `Root`.
2. Export format **Binary FBX**, choose that one clip, up axis Y, scale 1. Run **Check current scene** and confirm "No blocking errors". Export.

In Studio:

3. File > Import the same FBX. Set Rig Type **R15**, and set Scale Unit so the character is about the height of a default rig. Record the unit that worked and any warnings.
4. Avatar tab > Character: insert an R15 Block rig. Open the Animation Editor (Clip Editor), select the rig, create an animation.
5. ⋯ > Import > From FBX Animation, choose the file. Record any error text.
6. Play it. Compare with Sculta at 0 s, the middle and the end: same arm, same direction, no 90 degree turn, feet and root stay put, length 2 s at 30 fps.
7. Save, then Publish to Roblox only if you want the asset on your account.
8. For a custom (non-R15) rig, repeat 3 to 6 with Rig Type **Custom** on your own imported model.

Pass means steps 3, 5 and 6 work without errors and the poses match. Until then G6.29 stays partial.

## Round 5 · G6.18

Complete means, each compared by sampled world transforms or deformed vertices: (1) GLB and binary FBX exports of a moving, morphed character in independent readers; (2) Sculta's own import of those exports; (3) Sculta project and animation file round trips; (4) timing kept, including a 60-bone 60 s take, off-grid keys and stepped shapes.

Tolerances, set before this round's checks: joints within 1e-4 units and 0.05 degrees at 30 fps frames; duration within 1e-5 s; animation file keys within 1e-12; vertices 1e-5 (three.js), 1e-4 (Blender, on keys and frames), 1e-3 (Blender, between FBX keys); project reopen 1e-6.

### Result

G6.18 is complete on desktop. Evidence:

| Path | Check | Worst difference |
|---|---|---|
| Editor export, morphed and moving character → three.js, Blender 5.3.1 (GLB, both FBX readers) | `tests/gap6-mocap-morph-touch.py` | 9.8e-8 and 5.5e-7 units |
| Sculta project save and reopen → GLB | same | 9.8e-8 |
| Exported GLB opened in the editor → GLB, FBX | same | 9.8e-8 (GLB), 5.5e-7 (Blender) |
| 60 bones × 60 s → binary FBX (11.4 MiB) → Sculta import | `tests/gap6-studio-interchange.test.mjs` | within 1e-4 units, 0.05° |
| Same take, 24 fps keys, stepped bones and shape → Blender | `tests/gap6-studio-interchange-blender.py` | 1.1e-6 units, 3e-5°, shape 0 |
| Same take → animation file and back | interchange test | within 1e-12 |

Fixed on the way:

* Sculta imported its own FBX (any file with one top node and metre units) 100 times too small: FBXLoader drops the unit scale there, so it is now read from the file.
* Blender reads every FBX key as linear, which turned stepped tracks into ramps. A hold key 1 ms before each change keeps them stepped.
* The 60 s take passed neither the FBX sample cap nor the animation file's bone-key cap (now 130,000). Saving an animation file over 25 MiB, which could not be loaded again, is now refused.

Scope: Sculta's FBX import is motion only, so morphs come back in through GLB. The animation file holds the active facial clip only. Roblox Studio import belongs to G6.29.
