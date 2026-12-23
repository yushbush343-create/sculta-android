"""Reopen the waving person from person-generator-touch.py and the walking one from walk-touch.py in Blender (python with bpy): skeleton, textures, motion, loose hair and cloth must match the app."""
import json, os
import bpy
from mathutils import Vector
from mathutils.kdtree import KDTree

out = os.environ.get('SCULTA_OUT', '/tmp')
print('Blender', bpy.app.version_string)
for take, ext in [(t, e) for t in ('wave', 'walk') for e in ('glb', 'fbx')]:
    played = json.load(open(f'{out}/person-{take}.json')); count = {'wave': 103}.get(take)
    bpy.ops.wm.read_factory_settings(use_empty=True)
    if ext == 'glb': bpy.ops.import_scene.gltf(filepath=f'{out}/person-{take}.glb')
    else: bpy.ops.import_scene.fbx(filepath=f'{out}/person-{take}.fbx', anim_offset=0)
    scene = bpy.context.scene; rigs = [o for o in scene.objects if o.type == 'ARMATURE']
    assert len(rigs) == 1 and count in (None, len(rigs[0].data.bones)), [len(r.data.bones) for r in rigs]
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
    print(take, ext, 'ok,', len(parts), f'parts, {len(rigs[0].data.bones)} bones, farthest point from the app', round(max(worst.values()) * 1000, 3), 'mm')
