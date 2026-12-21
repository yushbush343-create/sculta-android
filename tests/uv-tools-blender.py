"""Reopen the uv-tools-touch.py exports in Blender: one shared image, UVs in range, intact rig."""
import os
import bpy
out = os.environ.get('SCULTA_OUT', '/tmp')
print('Blender', bpy.app.version_string)
for name, bones, parts in [('Crawler', 19, 3), ('Brute', 17, 15)]:
    for ext in ['glb', 'fbx']:
        bpy.ops.wm.read_factory_settings(use_empty=True)
        path = f'{out}/uv-{name}.{ext}'
        if ext == 'glb': bpy.ops.import_scene.gltf(filepath=path)
        else: bpy.ops.import_scene.fbx(filepath=path, anim_offset=0)
        rigs = [o for o in bpy.context.scene.objects if o.type == 'ARMATURE']
        body = [o for o in bpy.context.scene.objects if o.type == 'MESH' and not o.name.endswith('_Att') and o.find_armature()]
        assert len(rigs) == 1 and len(rigs[0].data.bones) == bones and len(body) == parts, (len(rigs), len(body))
        images = set()
        for o in body:
            assert all(-1e-4 <= c <= 1.0001 for loop in o.data.uv_layers[0].data for c in loop.uv), o.name
            assert not o.data.color_attributes, 'vertex colors would tint the texture twice'
            for slot in o.material_slots:
                images |= {n.image for n in slot.material.node_tree.nodes if n.type == 'TEX_IMAGE' and n.image}
        # Blender makes one datablock per material link in FBX, so count the embedded pictures instead.
        assert len({i.name.split('.png')[0] for i in images}) == 1, images
        assert open(path, 'rb').read().count(b'\x89PNG\r\n') == 1
        image = images.pop()
        print(name, ext, 'ok', tuple(image.size), len(body), 'parts')
