# Gap 15 — continuation, native FBX cameras and punctual lights

Starting at QA81 `6aa6601`, 15-06 native FBX treated cameras/lights as Null and warned they were omitted. The native 7.4 binary writer now emits connected Camera/Light Model and NodeAttribute records. A fixed axis-correction child preserves the original parent transform and animation tracks and keeps ordinary children in the original frame, without mutating source objects. Camera clip distances and orthographic width scale consistently with export scale. Perspective sensor, effective zoom/FOV, focal length, film offset and clipping are encoded; orthographic size and clip planes are encoded. Point, directional and spot lights encode type, color, percent intensity, cast-shadow flag and spot inner/outer angles. Three.js independent spot/sun direction is sampled from the actual target at export pose. Native ASCII FBX is unchanged. No new dependency or copied Blender implementation: the existing writer's wire format is used; Three 0.180.0 camera/light API and Blender 4.3.2 reader compatibility were independently verified.

## Verification

The three added focused tests initially failed on missing perspective attributes, coarse omission warnings and invalid projection accepted. After implementation, 16/16 binary writer/preflight tests passed; no failed/skipped tests. Node report samples actual Three animation for the independent oracle, not the emitted file.

```
node --test tests/fbx-camera-light.test.mjs tests/binary-fbx.test.mjs tests/preflight.test.mjs
mkdir -p /tmp/fbx-camera-light
FBX_CAMERA_LIGHT_FIXTURE=/tmp/fbx-camera-light node --test tests/fbx-camera-light.test.mjs
for axis in Y Z; do
  blender -b --factory-startup --disable-autoexec -t 2 --python-exit-code 1 \
    -P tests/fbx-camera-light-blender.py -- /tmp/fbx-camera-light/$axis.fbx
done
CHROMIUM_EXECUTABLE_PATH=/path/to/chromium python tests/fbx-camera-light-touch.py /tmp/fbx-camera-light
blender -b --factory-startup --disable-autoexec -t 2 --python-exit-code 1 \
  -P tests/fbx-camera-light-editor-blender.py -- /tmp/fbx-camera-light/editor.fbx
```

* Official Blender 4.3.2, revision `32f5fdce0a0a`, parsed both native FBX files with two real cameras (perspective/orthographic) and three real lights (point/sun/spot), no hidden light. Unsupported ambient retained as Empty. Nested animated camera position/orientation and attached child's world position compared at 0/.5/1 sec; max position error Y 7.54e-7 m, Z scale .5 3.77e-7 m; max direction/up-vector error 2.79e-7 for both axes. Effective vertical FOV, sensor ratio, near/far, orthographic size, color, exact numeric intensity, shadow flags, cone and penumbra independently assert tolerance 1e-5.
* Actual Chromium editor at 390x844 mobile touch: programmatically authored source GLB (box, perspective camera, point and spot lights, CameraPan clip), imported through native import handler, tapped Build, exported GLB (1 camera, 2 lights), saved/reopened editable project, re-exported GLB preserving counts, tapped animated binary FBX export. No page errors. Actual emitted FBX reopened in official Blender with real camera and both light types, correct cone/color/intensity, FOV and animated camera pan: max position error 4.77e-7 m. Screenshot `editor.png` produced from editor, not concept imagery.

## Limits

The light percentage is a numeric mapping, **not** photometric equivalence between renderers; physical light units, shadow softness, range/custom decay, maps, environment/area/ambient lights, camera crop/off-center orthographic bounds and animated independent aim constraints are not exported. Unsupported camera/light nodes remain ordinary transform empties and visible omissions are reported in preflight. The destination may choose its own aspect/render gate; off-center orthographic and crop warnings explicitly preserve access to the original source. Camera intrinsics animation is not supported (existing animation tracks are TRS/morph); destination lens shift behavior and arbitrary aspect/crop not claimed. Neither physical Android nor Roblox Studio tested. 15-06 remains open for advanced materials, UVs, morph normals and external compatibility; no new roadmap completion count claimed from partial implementation.

Subsequent continuation extends native FBX to four UV channels and scalar PBR approximations; see [material/UV verification](gap15-material-uv.md). Earlier limitations apply to the earlier checkpoint.
