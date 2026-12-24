# Gap 15 skeletal and FBX coverage audit (Wave 7, QA81 frozen source)

Read-only independent verification; no product source changes or new dependencies.
This evidence supplements the main Gap 15 memo and older `docs/interop.md`;
it is not a claim of comprehensive FBX fidelity or real Roblox Studio support.

## Focused inherited regressions

```
node --test tests/binary-fbx.test.mjs tests/character-binary-fbx.test.mjs \
 tests/fbx-export-core.test.mjs tests/gap5-deform-retarget.test.mjs \
 tests/gap5-export-roundtrip.test.mjs tests/rigging-core.test.mjs \
 tests/animation-core.test.mjs tests/animation-editor.test.mjs tests/motion.test.mjs
```

Frozen QA81 run: **69/69 passed; zero skipped or failed**, elapsed 7.86 seconds
host (concurrent tasks). Specific coverage: binary FBX 7400, clip subset/naming,
strict Float32/tick order, relative/absolute shape keys, shortest-arc rotations
past 90 degrees, emissive materials. Existing numeric binary parser and GLB
Three.js loader independently compare six character fixture types (blocky,
organic, quadruped, follower correctives, baked facial rig, Roblox-optimized),
non-identity sibling skeleton rest, normalized four-slot skin weights,
Y/Z up and scale, ASCII UV and malformed skin rejection. Retarget tests
cover differently named/proportioned rigs, exact rest orientations, scaled
and in-place root policies, live/baked sampling equivalence, missing
intermediate bones and appendages. Editing tests include interpolation,
linear/hold/cubic curves, shortest-path quaternion, strips/blends/repeats and
time quantization. These are supported tested algorithms, not an external
application retargeting claim.

## Actual Chromium + independent Blender

```
PATH=/path/to/chromium-directory:$PATH python tests/binary-fbx-touch.py
for axis in Y Z; do
 blender -b --factory-startup --disable-autoexec -t 2 --python-exit-code 1 \
  -P tests/fbx36-blender.py -- /tmp/Bend$axis.fbx
done
blender -b --factory-startup --disable-autoexec -t 2 --python-exit-code 1 \
 -P tests/fbx-character-blender.py
```

Actual mobile-sized Chromium touch fixture PASS: textured 2-bone skeletal
triangle in both axes; named Scout/Rowan character export selected `Look`
take at 0.5 scale, Y→Z, 12,280 triangles (body 9,912, hair 1,792, cape 576),
18 bones. Independent Blender 4.3.2 actual imports:
- Both Y-up and Z-up files recognized FBX 7400, armature Root/Tip and Bend
  action, UVs, embedded 4×4 Enamel image sampled red (R>0.95/G<0.05).
- Tip position at t=0, .5, 1 was respectively (0, ~0, 2),
  (-.70710677, ~0, 1.70710671), (-1.00000012, ~0, .99999976), within the
  existing 0.002 m numeric acceptance threshold in both axes.
- 18-bone FBX `Look` action, body width 1.84m, Hair cards and Cape preserved;
  head at frames 0, 15, 30 measured 0°, 22.49998184°, 44.99999101°, within
  0.01° threshold. No hardware or Studio claim.

## Feature-by-format assessment

| Requirement | Confirmed supported | Remaining |
|---|---|---|
| Meshes, UV, materials | Native binary FBX triangulated geometry, one UV primary, skin, color, normals and named materials; actual embedded color image and independent reopen | Extra UV-set semantics; advanced PBR roughness/metal/occlusion, alpha mode and double-sided material fidelity not complete |
| Cameras and lights | GLB desktop bridge includes both, external Blender bridge can convert FBX source | Native FBX exporter maps non-bone/non-mesh to Null; camera/lens/light data not encoded. Preflight explicitly warns. |
| Morphs | Native FBX position blend shapes (relative/absolute and packed/indexed keys), named animations and inherited external QA | Shape normals not exported; Roblox blend-shape runtime unverified. |
| Skin | Bind matrices, normalized up-to-four influences, native Y/Z scale, actual Blender two- and eighteen-bone animation; malformed input rejected | More than four weights intentionally refused, arbitrary nonstandard bind poses beyond fixtures unverified |
| Retarget | Rest matrices, name and proportion matching, in-place/scaled root, deterministic 30Hz baked and live parity tested | No native third-party retarget-map persistence through FBX, source IK/constraints not restored |
| Interpolation | Internal linear/step/cubic and quaternion/strip editing; binary 30fps baked samples, key order/duplicate correction | Exact original spline semantics or arbitrary timebase across FBX not guaranteed |
| External verification | Actual Blender/Godot GLB and Blender FBX supported workflows | Live Roblox Studio, imported third-party feature set, physical Android remain unverified |

15-06 remains open due concrete camera/light and advanced material coverage gap.
15-07 has substantial verified supported skeletal/retarget/root-motion baking,
but arbitrary imported rig, nonstandard format semantics, source constraints
and retarget metadata external interoperability are not claimed.

Additional original root-motion plus bend probe (native binary FBX exporter,
two bones, linear root translation 0→2 metres, 90° tip rotation, an explicit
camera and point light, Y/Z axis outputs): independent Blender sampled at
actual frame times nearest 0/.25/.5/.75/1 sec. Expected animated tip:
`(2*t - sin(pi*t/2), 0, 1 + cos(pi*t/2))`. Worst error was
**3.46×10⁻⁷ metres** in both axes, with normalized vertex weights and primary
UV/material retained. Initial oracle used requested .25/.75 rather than nearest
30fps frame times and failed (0.014/0.033m); corrected the test timebase, not
product behavior. Confirmed actual camera/light loss: imported cameras=0,
lights=0, Empty objects "OriginalCamera" and "OriginalLight" present, as
reported by native preflight. This is an additional independent manual fixture,
not a new committed automated test. Results do not justify marking complete
full FBX coverage.

## QA83 continuation supersedes QA81 capability limitations
The older table above remains a record of QA81. Current native binary writer now supports perspective/orthographic cameras plus point/directional/spot lights and animated camera transforms, four UV channels, scalar PBR approximation and packed metallic/roughness maps with verified linear channel extraction. Independent Blender tests and actual editor workflow establish the supported subset. Retarget moved from a disconnected route to reviewed native same-scene editable rig transfer; cross-axis root correction and off-grid hold/cubic sampling are tested. See [camera/light](gap15-camera-light.md), [UV/material](gap15-material-uv.md), [retarget](gap15-retarget.md), [fixed-topology Alembic bake](gap15-alembic-evidence.md). Native streaming, generalized format semantics, arbitrary imported rig mapping, shape normal fidelity, and real Studio import remain open; do not read the historical QA81 table as the current capability level or the new features as full format parity.
