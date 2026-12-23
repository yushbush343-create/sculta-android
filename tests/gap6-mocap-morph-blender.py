"""Run by gap6-mocap-morph-touch.py: Blender's skinned and shape-keyed vertices against the editor's."""
import json
import math
from pathlib import Path
import sys

import bpy
from mathutils import kdtree

folder = Path(sys.argv[sys.argv.index('--') + 1])
expected = json.loads((folder / 'editor.json').read_text())
bpy.ops.wm.read_factory_settings(use_empty=True)
scene = bpy.context.scene
scene.render.fps = 60  # every sample time is a whole frame
bpy.ops.import_scene.gltf(filepath=str(folder / 'editor.glb'))
rig = next(o for o in scene.objects if o.type == 'ARMATURE')
meshes = [o for o in scene.objects if o.type == 'MESH' and o.find_armature() == rig]
assert meshes and any(m.data.shape_keys for m in meshes), 'no skinned mesh with shape keys'


def tree(points):
    kd = kdtree.KDTree(len(points))
    for i, p in enumerate(points):
        kd.insert(p, i)
    kd.balance()
    return kd


worst, weights = 0.0, []
for time, want in zip(expected['times'], expected['points']):
    scene.frame_set(round(time * 60))
    graph = bpy.context.evaluated_depsgraph_get()
    got = []
    for mesh in meshes:
        shown = mesh.evaluated_get(graph)
        data = shown.to_mesh()
        for v in data.vertices:
            x, y, z = shown.matrix_world @ v.co
            got.append((x, z, -y))  # Blender is Z up, glTF is Y up
        shown.to_mesh_clear()
    weights.append(next(m.data.shape_keys.key_blocks[1].value for m in meshes if m.data.shape_keys))
    for source, other in ((got, tree(want)), (want, tree(got))):
        worst = max(worst, max(other.find(p)[2] for p in source))
print('Blender', bpy.app.version_string, 'max vertex distance', worst, 'shape weights', [round(w, 4) for w in weights])
assert math.isclose(weights[0], 0, abs_tol=1e-4) and math.isclose(weights[-1], 1, abs_tol=1e-4), weights
assert worst <= 1e-4, worst
print('Blender PASS')
