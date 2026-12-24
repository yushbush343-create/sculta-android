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

Actual mobile editor QA script added; browser launch crashed before app loaded on shared host under concurrent pressure (two attempts). Browser verification pending serial resource availability. No claim of editor workflow completion beyond native writer/preflight and independent Blender. PBR texture mapping beyond existing base color, normal and emissive still omitted; additional UV data not equivalent to non-primary UV texture mapping; FBX external applications vary; arbitrary materials/advanced shader extensions and morph normals still open. 15-06 remains unchecked, no phase-count increment.
