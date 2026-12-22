"""Reopen the clothed person from person-generator-touch.py in Blender (python with bpy): skeleton, textures and motion must match the app."""
import json, os
import bpy
from mathutils import Vector
from mathutils.kdtree import KDTree

out = os.environ.get('SCULTA_OUT', '/tmp'); played = json.load(open(f'{out}/person-wave.json'))
print('Blender', bpy.app.version_string)
for ext in ('glb', 'fbx'):
    bpy.ops.wm.read_factory_settings(use_empty=True)
    if ext == 'glb': bpy.ops.import_scene.gltf(filepath=f'{out}/person-wave.glb')
    else: bpy.ops.import_scene.fbx(filepath=f'{out}/person-wave.fbx', anim_offset=0)
    scene = bpy.context.scene; rigs = [o for o in scene.objects if o.type == 'ARMATURE']
    assert len(rigs) == 1 and len(rigs[0].data.bones) == 103, [len(r.data.bones) for r in rigs]
    parts = {o.name.replace('.', '_'): o for o in scene.objects if o.type == 'MESH' and o.find_armature() == rigs[0]}
    assert set(played) <= set(parts), (ext, sorted(parts), sorted(played))
    worst = {}
    for name, times in played.items():
        o = parts[name]; images = {n.image.name for m in o.data.materials for n in m.node_tree.nodes if n.type == 'TEX_IMAGE' and n.image}
        assert images and all(bpy.data.images[i].has_data or bpy.data.images[i].packed_file or bpy.data.images[i].size[0] for i in images), (ext, name, 'has no picture')
        assert max(sum(g.weight > 0 for g in v.groups) for v in o.data.vertices) <= 4, (ext, name)
        for t, points in times.items():
            scene.frame_set(round(scene.render.fps * float(t))); e = o.evaluated_get(bpy.context.evaluated_depsgraph_get()); tree = KDTree(len(e.data.vertices))
            for v in e.data.vertices: tree.insert(e.matrix_world @ v.co, v.index)
            tree.balance(); worst[name] = max(worst.get(name, 0), max(tree.find(Vector((x, -z, y)))[2] for x, y, z in points))
    assert max(worst.values()) < 5e-4, (ext, {k: round(v * 1000, 3) for k, v in worst.items()})
    print(ext, 'ok,', len(parts), 'parts, 103 bones, farthest point from the app', round(max(worst.values()) * 1000, 3), 'mm')
