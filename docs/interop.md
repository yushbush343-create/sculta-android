# What the exports keep (G3.28)

Each cell describes files exported through the app and reopened in Blender 5.3.1; every GLB also passed the Khronos validator (gltf-validator 2.0.0-dev.3.10) with 0 errors. **Roblox Studio has not been run.** The Roblox column says what is in the file; what Studio does with it comes from Roblox's documentation and is marked "docs".

Sample: generated people (waving, walking, bearded with expressions, grown hair), all six creatures, an R15 starter, a base character with an Outfit cape and hair, one with IK keys and a bend corrective, a box with a custom shape key, a box with layered PBR maps.

| | GLB | FBX (binary) | Roblox GLB (file; Studio untested) | Bake or do by hand |
|---|---|---|---|---|
| Skeleton | Kept: 16–126 bones, bone tracks and bind pose | Kept | Kept, written in rest pose. Docs: Studio drops bones without weights unless **Keep Zero Influence Bones** is on; root must sit at 0,0,0 with no weights | Older base characters warn about root weights and unfrozen joints: fix before Studio |
| IK / FK | No solver, goals or constraints. Keys arrive as bone rotations (FK) | Same | Same | Rebuild IK in the other tool |
| Skin weights | At most 4 bones per point (R15: 1). Importing a file with more is refused | Same | Same; docs: 4 is Roblox's limit | Nothing |
| Expressions and custom shape keys | Kept, with names and weight animation | Kept, with animation | Face on bones: generated people's expressions become up to 48 face bones (0.30 mm mean at keys, 0.85 mm between, worst point 3.3 mm). Off, or a custom key: stays a shape key. Docs: Roblox plays no blend-shape animation | Custom keys and non-generated faces need bones made elsewhere. The face bones are not mapped to FACS, so avatar face tracking will not drive them |
| Elbow/knee bend corrective (Set bend corrective) | Kept as a shape key with animated weight | Kept | In the file as a shape key; docs: will not play | Leave it off, or make a joint bone elsewhere |
| Follower bones (half, twist, muscles) | Motion written onto the bones in every clip | Same | Same, plain bones | Nothing; they do not follow new poses made outside Sculta |
| Clips | All clips | All, or one chosen | Exactly one. Docs: one animation per import, and the Animation Editor imports animation from **FBX** | For several clips, export each. Use binary FBX for the Animation Editor |
| Generated hair and beard (styled or grown) | Skinned cards | Skinned cards | Skinned cards | Turn on **Make Double Sided** in Studio (docs: off by default) |
| Loose hair, skirts, dresses | Motion baked into sample clips and hand-keyed Timeline, as bone turns | Same | Same | Nothing for those clips; new animations will not swing them |
| Outfit panel hair and cape | Skinned, so they follow the clip: hair from head to chest, cape from chest to hips. No sway and no avoiding the body: a cape longer than the default can be passed by a leg swinging back (in Walk at Length 150% by up to 4 cm, 5 cm at Fit 80%) | Same | Same | Nothing to follow the body; for swaying cloth use a generated skirt or dress. Bones are found by the app's, R15's and Mixamo's names; a rig without them keeps the parts static (the app says so). ASCII FBX (unrigged figures only) writes them as still meshes |
| Vertex colours | Kept | Kept | Kept (docs: imported) | Nothing |
| Base colour, normal, emissive maps | Kept, embedded, up to 1024 px here | Kept, embedded | Kept | Docs: normal maps must be OpenGL style, which glTF is |
| Roughness, metalness, occlusion maps | Kept (roughness and metalness merged) | **Lost** (app says so) | In the file; Studio's handling untested | Use GLB, or set the maps by hand |
| Tangents | Written for every normal-mapped mesh | None; the other tool computes them | As GLB; use by Studio unknown | Nothing |
| Glow, transparency, double-sided | Emissive colour and strength, alpha mask/blend, opacity, double-sided kept | Colour, opacity and glow kept; alpha comes from the picture; **double-sided and cutout/blend mode lost** | In the file; Studio's handling untested | Set AlphaMode, Transparency and glow in Studio |
| Sculta editing data | Extra node metadata only; other tools ignore it | None | As GLB | Keep the `.scultaproject` |

Other formats: **FBX (static ASCII)** refuses rigs, shapes and clips; it holds geometry, UVs, normals and one plain material, no pictures. Blender cannot open ASCII FBX, so this one was only read as text. **Quad OBJ** holds one quad cage (reopened: 160 quads), no rig, materials or clips.

## Fixed while checking

- ASCII FBX left Outfit hair and cape out, and creature, R15 and Mixamo bone names left them static. The creature case was checked in Blender 5.3.1 (GLB and binary FBX, parts follow Walk); R15 and Mixamo names by test only. ASCII FBX was read back with three.js, since Blender imports only binary FBX.
- Outfit panel hair and cape left as static meshes that stayed behind when the character moved. Checked in Blender 5.3.1 on GLB, Roblox GLB and binary FBX: hair travels 0.65 m and cape 0.21 m over a head turn and a bend, with no edge stretching more than 4 cm.
- Tangents were left off any mesh with hidden skin or collapsed UVs (skin, jacket, jeans), and where written they pointed a character map's green channel down.
- Binary FBX dropped glow colour and strength.

## Roblox documentation used

[Importer](https://create.roblox.com/docs/studio/importer), [mesh specifications](https://create.roblox.com/docs/art/modeling/specifications), [texture specifications](https://create.roblox.com/docs/art/modeling/texture-specifications), [facial animation and blend shapes](https://create.roblox.com/docs/onboarding/artists), [FACS heads](https://create.roblox.com/docs/art/characters/facial-animation/create-basic-heads), [FBX animation import](https://create.roblox.com/docs/resources/beyond-the-dark/custom-characters). Limits to mind: 20,000 triangles per mesh (the app blocks more), watertight meshes are asked for (the app warns about openings).

## How to repeat

`SCULTA_OUT=dir` with `tests/person-generator-touch.py`, `walk-touch.py`, `person-face-touch.py` and `monster-touch.py` and `outfit-export-touch.py`, then `person-blender.py`, `person-face-blender.py`, `monster-blender.py` and `outfit-export-blender.py` in Blender. The other samples were exported by hand-run scripts that are not in the repository.

## Still unverified

Anything inside Roblox Studio; a phone; ASCII FBX in an independent reader; how other tools than Blender read these files.
