# Gap 15 — native binary FBX UV channels and scalar material parameters

15-06 continuation from `e34b31f`: write independent named UV0/UV1/UV2/UV3 data (primary name `UV`, existing compatibility), unique LayerElementUV indices and associated Layer records. Existing character corner UV mapping remains primary. Secondary channels use same vertex indices; no geometry/rig/morph vertex layout changes. Count, finite component and contiguous channel validation shared by preflight and writer; each channel contributes to 25 MiB export budget. Static ASCII FBX still explicitly omits secondary UVs. FBX Phong exporter now maps scalar roughness (existing shininess formula), opacity/transparency, reflection/metalness and normal strength scalar. Unsupported alpha cutoff, double-sided rendering, physical material lobes and anisotropic/signed tangent normal strength reported. No new dependency or third-party implementation copied.

Focused tests initially failed (UV1 and scalar props absent, malformed UV accepted, missing warning). Then 29/29 focused including binary, preflight, camera-light and inherited rigged export roundtrip; no skips or failures. Independent official Blender 4.3.2 actual import: four named six-corner UV layers on a two-triangle indexed quad, exact UV max error 0, Base Color (0.1,0.35,0.65), Metallic=.74, Roughness=.31 and Alpha=.55 with max absolute error 2.38e-8. Blender interpretation not universal FBX material fidelity.

```
node --test tests/fbx-material-uv.test.mjs tests/binary-fbx.test.mjs tests/preflight.test.mjs tests/fbx-camera-light.test.mjs tests/gap5-export-roundtrip.test.mjs
FBX_MATERIAL_UV_FIXTURE=/tmp/material-uv.fbx node --test tests/fbx-material-uv.test.mjs
blender -b --factory-startup --disable-autoexec -t 2 --python-exit-code 1 -P tests/fbx-material-uv-blender.py -- /tmp/material-uv.fbx
CHROMIUM_EXECUTABLE_PATH=/path/to/chromium python tests/fbx-material-uv-touch.py /tmp/fbx-material-qa
blender -b --factory-startup --disable-autoexec -t 2 --python-exit-code 1 -P tests/fbx-material-uv-blender.py -- /tmp/fbx-material-qa/editor-material-uv.fbx
```

Actual mobile editor QA script initially encountered renderer crashes before app loaded under concurrent host pressure. Later serial QA succeeded: 390×844 Chromium touch, actual GLB import, Build, export GLB with four TEXCOORD channels, project save/reopen, re-export GLB, native binary FBX export. Independent official Blender reopened actual editor-emitted FBX with all four exact UV layers, max UV error 0 and scalar PBR max 2.38e-8. Zero page errors. PBR texture mapping beyond existing base color, normal and emissive still omitted; additional UV data not equivalent to non-primary UV texture mapping; FBX external applications vary; arbitrary materials/advanced shader extensions and morph normals still open. 15-06 remains unchecked, no phase-count increment.

## Wave 3 — embedded linear roughness/metallic maps

Native binary FBX now extracts Three.js/glTF packed texture green roughness and blue metallic channels into independent grayscale RGBA8 images, baking the corresponding scalar factor before serialization (avoids material-factor loss when external loaders connect a map directly). Cache key includes source texture identity, channel and factor; same factor/channel shares one image, different material factors are separate. Source buffers/materials never modified. Direct DataTexture or decoded canvas/image supports current untransformed UV0 only, map images limited to 4 megapixels, unsupported nonlinear color space and malformed RGBA8 rejected in preflight and writer. Ambient occlusion still explicitly omitted. FBX `ReflectionFactor` and `ShininessExponent` links are interpreted by Blender as metallic and roughness; other DCCs may interpret differently, so GLB remains fidelity path.

TDD initial red three failures (omission, unsupported color-space acceptance, missing channel extractor); final 32/32 relevant Node tests including earlier material/UV and camera/light, rigged round trips, no skips/fails. Actual Chromium canvas/native encoder (minimal page, no full viewport) wrote four meshes/materials, one shared DataTexture and one CanvasTexture: 5 embedded maps (shared two, one alternate factor, two canvas), source pixels/material scalars unchanged. Official Blender 4.3.2 independent actual output import linked each metallic/roughness socket to the correct packed Non-Color 2x2 image, count five distinct images, every RGBA sample in order verified with max decoded error 7.15e-8. Channel quantization is 8-bit, source factor baked to nearest byte; not higher precision texture parity or advanced shader equivalence.

```
node --test tests/fbx-pbr-textures.test.mjs tests/fbx-material-uv.test.mjs tests/preflight.test.mjs tests/binary-fbx.test.mjs tests/fbx-camera-light.test.mjs tests/gap5-export-roundtrip.test.mjs
CHROMIUM_EXECUTABLE_PATH=/path/to/chromium python tests/fbx-pbr-textures-browser.py /tmp/packed.fbx
blender -b --factory-startup --disable-autoexec -t 2 --python-exit-code 1 -P tests/fbx-pbr-textures-blender.py -- /tmp/packed.fbx
```

No native Studio or phone validation; full-editor touch test for multi-UV and scalar PBR now passed in serial lane. 15-06 remains open for alpha clip/double-side, animated material, broader material/UV mapping and full-format compatibility. No new complete phase claimed.
