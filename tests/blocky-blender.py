"""Reopen the blocky-touch.py exports in Blender (blender -b -P, or python with bpy) and check rig, parts and bend."""
import os
import bpy
from mathutils import Vector
out = os.environ.get('SCULTA_OUT', '/tmp')
print('Blender', bpy.app.version_string)
for style in ['Classic', 'Slim', 'Brute', 'Toon']:
    for ext in ['glb', 'fbx']:
        bpy.ops.wm.read_factory_settings(use_empty=True)
        path = f'{out}/blocky-{style}.{ext}'
        if ext == 'glb': bpy.ops.import_scene.gltf(filepath=path)
        else: bpy.ops.import_scene.fbx(filepath=path, anim_offset=0)
        scene = bpy.context.scene
        rigs = [o for o in scene.objects if o.type == 'ARMATURE']
        body = [o for o in scene.objects if o.name.endswith('_Geo')]
        assert len(rigs) == 1 and len(rigs[0].data.bones) == 17 and len(body) == 15
        assert all(o.find_armature() == rigs[0] and o.data.uv_layers and o.data.color_attributes for o in body)
        assert not [b for b in rigs[0].data.bones if b.name == 'Root' and any(
            g.group == o.vertex_groups[b.name].index for o in body if b.name in o.vertex_groups for v in o.data.vertices for g in v.groups if g.weight > 0)]

        def corners(name, seconds):
            scene.frame_set(round(scene.render.fps * seconds))
            o = scene.objects[name].evaluated_get(bpy.context.evaluated_depsgraph_get())
            return [o.matrix_world @ v.co for v in o.data.vertices]

        def size(points): return Vector([max(p[i] for p in points) - min(p[i] for p in points) for i in range(3)])
        rest, bent = size(corners('LeftLowerArm_Geo', 0)), size(corners('LeftLowerArm_Geo', 1))
        # A rigid 90 degree X turn swaps depth (Blender Y) with height (Blender Z).
        assert (Vector((rest.x, rest.z, rest.y)) - bent).length < .002, (style, ext, rest, bent)
        still = [(a - b).length for a, b in zip(corners('RightHand_Geo', 0), corners('RightHand_Geo', 1))]
        assert max(still) < 1e-4
        everything = [p for o in body for p in corners(o.name, 0)]
        print(style, ext, 'ok', [round(v / .28, 2) for v in size(everything)], 'studs')
