"""Reopen the GLB of face-audio-e2e.py in Blender (python with bpy): the performance clip must pose the face as the app did."""
import json, os
import bpy
from mathutils import Vector
from mathutils.kdtree import KDTree

out = os.environ.get('SCULTA_OUT', '/tmp'); want = json.load(open(f'{out}/face-e2e.json'))
print('Blender', bpy.app.version_string)
bpy.ops.wm.read_factory_settings(use_empty=True)
scene = bpy.context.scene; scene.render.fps = 100
bpy.ops.import_scene.gltf(filepath=f'{out}/face-e2e.glb')
for rig in (o for o in scene.objects if o.type == 'ARMATURE'): rig.data.pose_position = 'REST'
# The importer names skinned mesh objects after the unnamed glTF meshes, so map them through the node names.
data = open(f'{out}/face-e2e.glb', 'rb').read(); doc = json.loads(data[20:20 + int.from_bytes(data[12:16], 'little')])
parts = {n['name']: scene.objects.get(f"Mesh_{n['mesh']}") or scene.objects[n['name']] for n in doc['nodes'] if 'mesh' in n}
for name in ('Body', 'Teeth', 'Lashes', 'Beard'):
    anim = parts[name].data.shape_keys.animation_data; track = anim.nla_tracks[want['clip']]
    anim.use_nla = False; anim.action = track.strips[0].action; anim.action_slot = track.strips[0].action_slot
worst_weight = worst_place = 0
for time, weights in want['weights'].items():
    f = scene.render.fps * float(time); scene.frame_set(int(f), subframe=f - int(f))
    keys = parts['Body'].data.shape_keys.key_blocks
    worst_weight = max(worst_weight, *(abs(keys[n].value - v) for n, v in weights.items()))
    for part, times in want['places'].items():
        e = parts[part].evaluated_get(bpy.context.evaluated_depsgraph_get()); tree = KDTree(len(e.data.vertices))
        for v in e.data.vertices: tree.insert(e.matrix_world @ v.co, v.index)
        tree.balance()
        worst_place = max(worst_place, *(tree.find(Vector((x, -z, y)))[2] * 1000 for x, y, z in times[time]))
# Set before the first run: a thousandth of a shape and a tenth of a millimetre.
assert worst_weight < .001 and worst_place < .1, (worst_weight, worst_place)
print('PASS', len(want['weights']), 'times, worst shape weight error', worst_weight, ', worst point', round(worst_place, 4), 'mm')
