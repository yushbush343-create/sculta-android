"""Run by gap6-mocap-morph-touch.py: Blender's skinned and shape-keyed vertices against the editor's."""
import json
import math
from pathlib import Path
import sys

import bpy
from mathutils import kdtree

folder = Path(sys.argv[sys.argv.index('--') + 1])
expected = json.loads((folder / 'editor.json').read_text())


def load(kind):
    bpy.ops.wm.read_factory_settings(use_empty=True)
    scene = bpy.context.scene
    scene.render.fps = 60  # for glTF; the FBX readers replace this with the file's own rate
    # Both of Blender's FBX readers default to shifting animation by one frame.
    if kind == 'glb':
        bpy.ops.import_scene.gltf(filepath=str(folder / 'editor.glb'))
    elif kind == 'fbx':
        bpy.ops.import_scene.fbx(filepath=str(folder / 'editor.fbx'), anim_offset=0)
    else:
        bpy.ops.wm.fbx_import(filepath=str(folder / 'editor.fbx'), anim_offset=0)
    rig = next(o for o in scene.objects if o.type == 'ARMATURE')
    meshes = [o for o in scene.objects if o.type == 'MESH' and o.find_armature() == rig]
    assert meshes and any(m.data.shape_keys for m in meshes), 'no skinned mesh with shape keys'
    return scene, meshes


def tree(points):
    kd = kdtree.KDTree(len(points))
    for i, p in enumerate(points):
        kd.insert(p, i)
    kd.balance()
    return kd


def compare(kind):
    scene, meshes = load(kind)
    errors, weights = [], []
    for time, want in zip(expected['times'], expected['points']):
        frame = time * scene.render.fps / scene.render.fps_base
        scene.frame_set(int(frame + 1e-6), subframe=max(0.0, frame - int(frame + 1e-6)))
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
        errors.append(max(max(other.find(p)[2] for p in source) for source, other in ((got, tree(want)), (want, tree(got)))))
    print(kind, 'Blender', bpy.app.version_string, 'max vertex distance per time', [f'{e:.2e}' for e in errors],
          'shape weights', [round(w, 4) for w in weights])
    assert math.isclose(weights[0], 0, abs_tol=1e-4) and math.isclose(weights[-1], 1, abs_tol=1e-4), weights
    # Limits fixed before the first run. FBX keys are 30 a second, so a time between two keys follows
    # the FBX curve shape rather than the editor's and gets 1e-3 instead of 1e-4.
    for time, error in zip(expected['times'], errors):
        limit = 1e-4 if kind == 'glb' or abs(time * 30 - round(time * 30)) < 1e-6 else 1e-3
        assert error <= limit, (kind, time, error, limit)


for kind in ['glb'] + (['fbx', 'fbx (new importer)'] if (folder / 'editor.fbx').exists() else []):
    compare(kind)
print('Blender PASS')
