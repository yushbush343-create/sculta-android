# G14.39 export verification

Verdict: NOT MET. No live Roblox Studio run, and no independent Roblox file reader applies (below).

## What ran
- Engine: sculta-androidrust 00e82449f6bc806a746f0d839e329c84250fed1c, `scripts/prepare-engine.sh`.
- `npm run check` with all fixes: 3148 tests, 3146 pass, 0 fail, 2 skipped (before the fixes, at 91473ae: 3147, 3145, 0, 2).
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

## Limits (Roblox/creator-docs main, content/en-us, read 2026-12-25)
- art/modeling/specifications.md: 20,000 triangles per mesh; at most 4 bones or joints per vertex; no root influences. reference/engine/classes/EditableMesh.yaml: 20,000 triangles, 60,000 vertices, 4 bones per vertex, bone names up to 100 characters. Neither page states a bone-count limit; the app applies none.
- art/modeling/texture-specifications.md says up to 4096x4096 in its general section, and 1024x1024 in a later requirements list and tier table. Studio preflight now blocks above 4096 (was 2048). Marketplace avatar assets are limited to 2048 (avatar/character-bodies/specifications.md); not enforced.
- Separate paths stay at 1024: surface package painting (EditableImage) and flipbook sheets. The physics flipbook audit allowed 2048; now 1024.

## Fixed
1. A project with a rigged copy (rig LOD) could be saved but not reopened ("Missing rig mesh in project."): animation IDs were assigned after the scene GLB was written. Regression: the browser test above.
2. A GLB with a second influence set (GLTFLoader names it `joints_1`) was not recognised by FBX export or preflight. Test: `tests/gap14-export-influences.test.mjs`. Studio check now says to reduce to four.
3. Texture limit raised to 4096 for Studio preflight; physics flipbook audit lowered to 1024.
4. Stale assumptions in tests: integrated export (read the scene before reopen finished; expected spaces in names) and fbx-character-blender (took the first skinned mesh as the body).

## Follow-up checks
- FBX variants in Blender 4.3.2: `binary-fbx-touch.py` passed; `fbx36-blender.py` passed for Y-up and Z-up; `fbx-character-blender.py` (Z-up, scale 0.5) passed.
- Benchmarks: vase 3528 to 3526 and lantern 756 to 748 vertices come from e4e8d087, which drops vertices no triangle uses. Triangles unchanged. The generator is deterministic (two identical runs) and ce0ba36c and 55f4d1c6 reproduce the committed counts. The committed JSON is stale.
- Reconstruction: all 8 image cases in the matrix are byte-identical (SHA-256). The other records are stereo and depth cases with no matrix entry. Timings are host dependent.
- Reopen renames "Rig LOD grid" to "Rig_LOD_grid" (GLTFLoader sanitises node names). After reopen both rigs keep their track, and the selected clip exported to GLB and FBX still drives the mesh. Cosmetic; not changed.
- Over-limit cases are in `tests/preflight.test.mjs`; duplicate or unnamed bones only warn.

## Studio steps (manual)
1. Studio > Avatar/Home > Import 3D, choose `selected-rig-lod.fbx`. Expect no errors in the importer, two rigged meshes (288 and 144 triangles), two bones each.
2. Check size: each grid is 1 m wide; expect about 3.6 studs at 0.28 m per stud. If 1 or 100 studs, record the import unit setting.
3. Check orientation: grid stands upright in the XY plane.
4. Check texture: red with one blue quadrant. Assign the image by hand if the importer does not, and note it.
5. Open the Animation Editor on the rig and import the FBX animation. Expect the root to slide along +X over 1 second with no distortion.
6. Repeat step 1 with `selected-roblox-preflight.glb`; expect the same result.
7. For a package ZIP: follow its README.txt, run `PlaceImported.luau`. Expect all parts placed with no gaps and no Output errors.
8. Import a mesh with a 2048 texture and record the resolution Studio keeps (the docs page conflicts).
