"""Independently verify sampled evaluated mesh geometry from actual converted GLB."""
import json
import sys
from pathlib import Path
import bpy
from mathutils import Vector
expected_path, glb_path = sys.argv[sys.argv.index("--") + 1:]
expected = json.loads(Path(expected_path).read_text())
bpy.ops.wm.read_factory_settings(use_empty=True)
bpy.context.scene.render.fps = 24
bpy.ops.import_scene.gltf(filepath=glb_path)
scene = bpy.context.scene
meshes = [obj for obj in scene.objects if obj.type == "MESH"]
assert len(meshes) == 1, [obj.name for obj in meshes]
mesh = meshes[0]
assert mesh.data.shape_keys and len(mesh.data.shape_keys.key_blocks) == 5
assert len(bpy.data.actions) >= 1
assert len(mesh.data.uv_layers) >= 1
report = {}
# A GLB clip starts at time zero; Blender importer may place time zero at frame 0
# or 1 depending on version. Derive the exact start from the imported keyframes.
# Blender 5 removed Action.fcurves in favour of layered channel bags.
curves = [curve for act in bpy.data.actions for curve in (act.fcurves if hasattr(act, "fcurves") else
          [c for layer in act.layers for strip in layer.strips for bag in strip.channelbags for c in bag.fcurves])]
first_frame = int(round(min(p.co.x for c in curves for p in c.keyframe_points)))
for index, frame in enumerate(sorted(expected, key=int)):
    scene.frame_set(first_frame + index)
    dep = bpy.context.evaluated_depsgraph_get()
    evaluated = mesh.evaluated_get(dep)
    actual = [evaluated.matrix_world @ v.co for v in evaluated.data.vertices]
    target = [Vector(co) for co in expected[frame]["vertices"]]
    # Vertex splitting for UV seams may change cardinality; symmetric max distance
    # catches both missing or displaced target vertices and spurious output.
    error = max(max(min((a-b).length for b in target) for a in actual),
                max(min((a-b).length for a in actual) for b in target))
    triangles = sum(len(p.vertices) - 2 for p in evaluated.data.polygons)
    assert triangles == expected[frame]["triangles"], (frame, triangles)
    assert error < 2e-5, (frame, error, first_frame)
    report[frame] = {"max_position_error_metres": error, "triangles": triangles}
assert max((Vector(a)-Vector(b)).length for a,b in zip(expected["1"]["vertices"],expected["5"]["vertices"])) > .25
print("GAP15_ABC_VERIFIED", json.dumps(report))
