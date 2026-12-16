# Production export and Roblox Studio checks

Use **Export checks → Check current scene** after editing and before saving. Correct blocking errors. Inspect warnings even when export is available. A clean report cannot guarantee acceptance by a downstream importer.

| Output | Geometry and appearance | Rig and motion | Intended use |
|---|---|---|---|
| Sculta project | Embedded scene, script, editable masks, levels, cages and paint layers where present | Editable rigs, keys and expression recipes | Reopen in Sculta. Undo history stays in the current session. |
| GLB | Visible meshes, normals, UVs and supported PBR images | Skin, position morphs, object and bone transforms, keyed clips | Animated interchange. Image layers flatten. |
| Roblox Studio checks · GLB | Same geometry with additional checks for general meshes | Choose one clip when multiple clips exist. Other clips stay in the project. | Candidate for Studio testing. Studio support is unconfirmed. |
| Static FBX · ASCII 7.4 | Triangles, flat normals, primary UVs, decomposed world transforms, first material. No embedded images or vertex colors. | Rigged, animated and morph meshes blocked | Static interchange only. Some readers require binary FBX. |
| Standalone GLB scene | Materials, skin, morphs and supported animation clips | Choose a clip in the timeline. Use the dope sheet for linear or stepped keys. Cubic splines are read-only. | Export GLB or save a project. |
| GLB in a compound CAD script | Mesh geometry | No editable animation import | Use the project file to resume editing. |

Coordinates are Y up. Numeric dimensions are preserved. GLB uses meters and FBX declares centimeters. A model 2 units tall has different physical sizes in those formats. Check import units and scaling. Preview lights, ground, weight colors and viewport helpers do not ship. The mobile file limit is 25 MB. Keep the editable project separately.

## Automated fixtures

Run from the Android repository after preparing assets. Python Playwright, Chromium, Node and Blender 4.3.2 are used. Keep the extra validation dependencies outside the app.

```sh
out=$(mktemp -d)
python tests/export-roundtrip.py "$out"
python tests/glb-import-touch.py "$out/StudioFixture.glb" --multi "$out/TwoClips.glb"
python tests/glb-import-touch.py "$out/StudioFixture.glb" "$out/StudioFixture.glb"
npm install --prefix "$out" three@0.180.0 gltf-validator
node tests/export-independent.mjs "$out" "$out"
blender -b --python-exit-code 1 -P tests/export-blender.py -- "$out"
python tests/morph-touch.py
```

The synthetic T-pose has separate intersecting primitives and no texture image. It tests file interchange and is not a production avatar. The GLB loader must sample Smile at 0.5 and the left elbow at 30° halfway through Wave. Blender must import 18 bones, normalized vertex groups and both action channels. The untextured UV set may produce an informational validator message. FBXLoader must recover 3,720 triangle corners and matching normals and UVs. The touch test also covers refusing animated FBX, choosing one of two clips and reopening the original project.

## Manual Studio import record

**Status — untested.** Use a local blank place. Do not publish or upload assets as part of this test. Record Studio version, OS, date, APK commit, file checksum, importer options and all warnings. Stop if any step requires publishing.

1. Read the [general modeling specifications](https://create.roblox.com/docs/art/modeling/specifications) and [3D Importer documentation](https://create.roblox.com/docs/art/modeling/3d-importer). Check for changed limits. The general 20,000 triangle limit per mesh and four influences per vertex do not replace avatar-specific requirements.
2. Import StudioFixture.glb through the 3D Importer. Record whether Studio accepts GLB, its detected scale, upright orientation, hierarchy and visible surfaces. Inspect the root pivot, weights and joint transforms. Sculta starter rigs may have an offset or weighted root. These are warnings requiring manual correction.
3. Inspect the Wave clip in the Animation Editor. Verify elbow deformation at 0, 0.5 and 1 seconds. Record morph playback separately. Check for missing bones, reset transforms, missing channels and differences in timing. If any feature is unsupported, mark it explicitly.
4. Import StudioFixture.fbx separately as static geometry. Record ASCII support or rejection. Verify orientation, UVs, dimensions and material. No animation is expected.
5. Repeat with a textured mesh and a real character. Check color, normal, metalness and roughness independently. Record pass, failure or untested for each feature and attach screenshots. Only claim the exact combinations confirmed in Studio. Avatar bodies, layered clothing, cages and facial animation compliance require separate testing.
