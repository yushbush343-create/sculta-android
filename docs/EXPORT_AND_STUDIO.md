# Production export and Roblox Studio checks

Use **Export checks → Check current scene** after editing and before saving. Correct blocking errors. Inspect warnings even when export is available. A clean report cannot guarantee acceptance by a downstream importer.

| Output | Geometry and appearance | Rig and motion | Intended use |
|---|---|---|---|
| Sculta project | Embedded scene, script, editable masks, levels, cages and paint layers where present | Editable rigs, keys and expression recipes | Reopen in Sculta. Undo history stays in the current session. |
| GLB | Visible meshes, normals, UVs and supported PBR images | Skin, position morphs, object and bone transforms, keyed clips | Animated interchange. Image layers flatten. |
| Roblox Studio checks · GLB | Same geometry with additional checks for general meshes | Choose one clip when multiple clips exist. Other clips stay in the project. | Candidate for Studio testing. Studio support is unconfirmed. |
| Binary FBX · rigs | Triangles, vertex colors, primary UVs, material groups and embedded base color, normal and emissive PNGs | Skin weights, bind pose, named object and bone clips sampled at 30 fps | Choose Y or Z up and an output scale. Outfit hair and cloth follow the skeleton without sway. |
| Static FBX · ASCII 7.4 | Triangles, flat normals, primary UVs, decomposed world transforms, first material. No embedded images or vertex colors. | Rigged, animated and morph meshes blocked | Static interchange only. Some readers require binary FBX. |
| Standalone GLB scene | Materials, skin, morphs and supported animation clips | Choose a clip in the timeline. Use the dope sheet for linear or stepped keys. Cubic splines are read-only. | Export GLB or save a project. |
| GLB in a compound CAD script | Mesh geometry | No editable animation import | Use the project file to resume editing. |

GLB and static ASCII FBX use Y up. GLB uses meters and ASCII FBX declares centimeters. A model 2 units tall has different physical sizes in those formats. Check import units and scaling. Preview lights, ground, weight colors and viewport helpers do not ship. The mobile file limit is 25 MB. Keep the editable project separately.

## Binary FBX checks

On branch `51-60`, select **Animate → Original character** to create a rigged body and a two-second wave. Save a **Sculta project** to reopen it. Use **Binary FBX** to carry the rig, weights and baked wave into another app. The phone-size browser flow is tested; an Android file-picker pass and Roblox Studio import are still open.

Animation selection and the optional clip name apply to this export. A single export can contain several uniquely named takes. Use a separate export for each renamed take. The output uses meters and a root transform for axis and size conversion. The scene check reports dimensions before scaling. Textures use UV0 with no transform and a maximum of 4 megapixels per image. Roughness, metalness and occlusion maps are omitted. Use GLB for these maps and for facial shape keys. Check the receiving app’s vertex color support and inspect fast rotations after sampling.

Run these commands after preparing the Android assets. Set THREE_PREFIX to the temporary npm prefix containing three@0.180.0.

```sh
python tests/binary-fbx-touch.py
node tests/binary-fbx-reader.mjs "$THREE_PREFIX"
blender -b --python-exit-code 1 -P tests/fbx36-blender.py -- /tmp/BendY.fbx
blender -b --python-exit-code 1 -P tests/fbx36-blender.py -- /tmp/BendZ.fbx
blender -b --python-exit-code 1 -P tests/fbx-character-blender.py
```

On Android, save both axis variants through the document picker. Import them on a second computer without external texture files. Check dimensions, orientation, weights, color and clip timing in the destination app. Record any Roblox Studio changes separately.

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

The synthetic T-pose has separate intersecting primitives and no texture image. It tests file interchange and is not a production avatar. The GLB loader must sample Smile at 0.5 and the left elbow at 30° halfway through Wave. Blender must import 18 bones, normalized vertex groups and both action channels. The untextured UV set may produce an informational validator message. FBXLoader must recover 3,720 triangle corners and matching normals and UVs. The touch test also covers refusing animation in ASCII FBX, choosing one of two clips and reopening the original project.

## Manual Studio import record

**Status — untested.** Use a local blank place. Do not publish or upload assets as part of this test. Record Studio version, OS, date, APK commit, file checksum, importer options and all warnings. Stop if any step requires publishing.

1. Read the [general modeling specifications](https://create.roblox.com/docs/art/modeling/specifications) and [3D Importer documentation](https://create.roblox.com/docs/art/modeling/3d-importer). Check for changed limits. The general 20,000 triangle limit per mesh and four influences per vertex do not replace avatar-specific requirements.
2. Import StudioFixture.glb through the 3D Importer. Record whether Studio accepts GLB, its detected scale, upright orientation, hierarchy and visible surfaces. Inspect the root pivot, weights and joint transforms. Sculta starter rigs may have an offset or weighted root. These are warnings requiring manual correction.
3. Inspect the Wave clip in the Animation Editor. Verify elbow deformation at 0, 0.5 and 1 seconds. Record morph playback separately. Check for missing bones, reset transforms, missing channels and differences in timing. If any feature is unsupported, mark it explicitly.
4. Import StudioFixture.fbx separately as static geometry. Record ASCII support or rejection. Verify orientation, UVs, dimensions and material. No animation is expected.
5. Repeat with a textured mesh and a real character. Check color, normal, metalness and roughness independently. Record pass, failure or untested for each feature and attach screenshots. Only claim the exact combinations confirmed in Studio. Avatar bodies, layered clothing, cages and facial animation compliance require separate testing.

## R15 starters

Harbor and Summit use the standard hierarchy in the [Roblox body specifications](https://create.roblox.com/docs/avatar/character-bodies/specifications). Root and LowerTorso have zero pivots. Each segment is fully weighted to its matching bone. The 19 small gold mesh markers follow their respective joints. Grip markers are perpendicular to the arms in the rest pose.

Treat the report as an editing aid. It compares axis-aligned rest bounds in an I-pose at 0.28 m per stud. Studio may rotate or rescale parts during validation. The facial check looks for matching named position targets from the [17 required poses](https://create.roblox.com/docs/avatar/dynamic-heads/specifications). It cannot evaluate expression quality or validate bone-driven FACS data. Both starters use static heads. They lack inner and outer cages. Roblox describes automatic conversion of _Att meshes for imports with caging data. Check the actual conversion before relying on these helpers.

### Cloud checks

Run the touch test with prepared assets. Set VALIDATOR_PREFIX to a temporary npm prefix with gltf-validator installed.

```sh
python tests/r15-touch.py
node tests/r15-validator.mjs "$VALIDATOR_PREFIX"
blender -b --python-exit-code 1 -P tests/r15-blender.py
```

The Harbor test moves and realigns Hat_Att, keys a 60° left arm lift, reloads the project and exports GLB and binary FBX. Blender checks for a single shared armature, all parts and markers, the starting and sampled hand positions, motion of the grip marker and a stationary opposite hand.

Blocky styles (Classic, Slim, Brute, Toon) have their own touch and Blender checks. Set CHROMIUM if it is not on PATH.

```sh
python tests/blocky-touch.py
blender -b --python-exit-code 1 -P tests/blocky-blender.py
python scripts/render-blocky.py /tmp/styles.png
```

### Studio and phone record

No Studio import or physical phone run recorded yet. On the Tecno, create each starter, adjust a grip, undo, save, reopen and export. In Studio, record the version, import options, dimensions, body names, attachment conversion, arm movement and any cage or face validation messages for each format. Keep the results separate from general mesh import tests.
