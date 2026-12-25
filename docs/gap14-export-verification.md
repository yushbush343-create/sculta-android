# G14.39 export verification

Verdict: NOT MET. No live Roblox Studio run, and no independent Roblox file reader applies (below).

## What ran
- Engine: sculta-androidrust 00e82449f6bc806a746f0d839e329c84250fed1c, `scripts/prepare-engine.sh`.
- `npm run check` at 91473ae, before the fixes here: 3147 tests, 3145 pass, 0 fail, 2 skipped, 1201 s. After the fixes only the affected tests were rerun.
- `tests/gap14-integrated-export-browser.mjs` (Chromium, 390x844): one project with two textured (64x64) skinned meshes, two bones, weights and clips; project reopen; GLB, Studio-check GLB and binary FBX export.
- `tests/gap14-integrated-export-blender.py`, official Blender 4.3.2 (tar.xz SHA-256 4da1c956673c0485e63054e563ee69198cc8f80d8157dd7592dffc8a6a5592e6).
- `tests/gap14-roblox-package-export.mjs` and `gap14-roblox-package-blender.py`: offline package passed, max bounds error 0 studs.
- Numbers and hashes: `docs/gap14-evidence/export/`.

## Proven by an independent reader (Blender)
- GLB and FBX: 288 and 144 triangle meshes, two armatures with two bones, mixed weights summing to 1, UVs, the 64x64 image.
- Selected clip: animated vertices match the source motion (+X 0.2 over the clip) within 0.001.
- Package GLBs: part and triangle counts, bounds.

## Not proven
- The app writes no .rbxm, .rbxmx, .rbxl or package model. Its Roblox outputs are GLB/FBX and ZIPs of GLB, manifest and Luau. So rbx-dom or Lune had nothing to read, and the Luau scripts were not executed or compiled.
- Only live Studio can prove import, scale, rig creation, texture assignment, clip playback and script behaviour.

## Limits (official docs, read 2026-12-25)
- https://create.roblox.com/docs/art/modeling/specifications : 20,000 triangles per mesh (app: error).
- https://create.roblox.com/docs/art/modeling/texture-specifications : textures up to 1024x1024. The app only blocked above 2048; it now also warns above 1024.
- Bone count and per-vertex influence limits were not re-read from a docs page; the app keeps 4 influences.

## Fixed
1. A project with a rigged copy (rig LOD) could be saved but not reopened ("Missing rig mesh in project."): animation IDs were assigned after the scene GLB was written. Regression: the browser test above.
2. A GLB with a second influence set (GLTFLoader names it `joints_1`) was not recognised by FBX export or preflight. Test: `tests/gap14-export-influences.test.mjs`. Studio check now says to reduce to four.
3. Missing 1024 texture warning.
4. Two stale assumptions in the integrated export tests (read the scene before reopen finished; expected spaces in reloaded names).

## Open
- Reopening a project renames "Rig LOD grid" to "Rig_LOD_grid" (GLTFLoader sanitises node names), and exports keep that. Not changed: imported clips and animation bindings resolve by these names.
- Over-limit triangles, dimensions and textures are covered by `tests/preflight.test.mjs`; duplicate or unnamed bones only warn; FBX axis variants were not re-run in Blender here.
- Benchmarks: procedural triangle counts match the committed file. Vertices differ for vase (3528 committed, 3526 now) and lantern (756, 748). Reconstruction benchmark ran (13 cases, 2.8 s, peak 81 MB); per-case comparison with the matrix was not done. Timings are host dependent.

## Studio steps (manual)
1. Studio > Avatar/Home > Import 3D, choose `selected-rig-lod.fbx`. Expect no errors in the importer, two rigged meshes (288 and 144 triangles), two bones each.
2. Check size: each grid is 1 m wide; expect about 3.6 studs at 0.28 m per stud. If 1 or 100 studs, record the import unit setting.
3. Check orientation: grid stands upright in the XY plane.
4. Check texture: red with one blue quadrant. Assign the image by hand if the importer does not, and note it.
5. Open the Animation Editor on the rig and import the FBX animation. Expect the root to slide along +X over 1 second with no distortion.
6. Repeat step 1 with `selected-roblox-preflight.glb`; expect the same result.
7. For a package ZIP: follow its README.txt, run `PlaceImported.luau`. Expect all parts placed with no gaps and no Output errors.
8. Upload a mesh with a 2048 texture only to confirm Studio downscales it to 1024.
