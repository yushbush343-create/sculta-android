"""Reopen the exports of person-face-touch.py in Blender (python with bpy): the face on bones must play like the app's shape keys."""
import json, os
import bpy
from mathutils import Vector
from mathutils.kdtree import KDTree

out = os.environ.get('SCULTA_OUT', '/tmp'); played = json.load(open(f'{out}/person-face.json'))
print('Blender', bpy.app.version_string)
for name, ext, keys in (('person-face', 'fbx', True), ('person-face-roblox', 'glb', False), ('person-face-roblox', 'fbx', False)):
    bpy.ops.wm.read_factory_settings(use_empty=True); path = f'{out}/{name}.{ext}'
    if ext == 'glb': bpy.ops.import_scene.gltf(filepath=path)
    else: bpy.ops.import_scene.fbx(filepath=path, anim_offset=0)
    scene = bpy.context.scene; rig, = [o for o in scene.objects if o.type == 'ARMATURE']
    parts = {o.name.split('.')[0]: o for o in scene.objects if o.type == 'MESH'}
    assert bool(parts['Body'].data.shape_keys) == keys, (name, ext)
    report = []
    for part, times in played.items():
        o = parts[part]; assert max(sum(g.weight > 0 for g in v.groups) for v in o.data.vertices) <= 4
        for t, points in times.items():
            f = scene.render.fps * float(t); scene.frame_set(int(f), subframe=f - int(f)); e = o.evaluated_get(bpy.context.evaluated_depsgraph_get()); tree = KDTree(len(e.data.vertices))
            for v in e.data.vertices: tree.insert(e.matrix_world @ v.co, v.index)
            tree.balance(); d = [tree.find(Vector((x, -z, y)))[2] * 1000 for x, y, z in points]; report.append((part, t, sum(d) / len(d), max(d)))
    keyed = [r for r in report if float(r[1]) % .5 == 0]; between = [r for r in report if r not in keyed]
    # Shape keys come back exactly. On bones a point may differ where five of them meet, and between keys a jaw swings in an arc while a shape key cuts straight across.
    for rows, mean, most in ((keyed, .02 if keys else .35, .1 if keys else 6), (between, .02 if keys else 1.2, .1 if keys else 6)):
        worst = max(rows, key=lambda r: r[2]); assert worst[2] < mean and max(r[3] for r in rows) < most, (name, ext, worst, max(rows, key=lambda r: r[3]))
    print(name, ext, 'ok,', len(rig.data.bones), 'bones, worst mean at keys', round(max(r[2] for r in keyed), 3), 'mm, between keys', round(max(r[2] for r in between), 3), 'mm, worst point', round(max(r[3] for r in report), 2), 'mm')
