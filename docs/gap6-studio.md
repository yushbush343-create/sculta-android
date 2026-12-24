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

* Binary FBX holds 180,000 samples. A 60-bone take with position, rotation and scale keys passes that at about 33 s, so the 60 s take cannot be exported for Studio in one clip. Preflight now warns; the limit is unchanged.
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
