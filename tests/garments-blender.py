"""Reopen the garments-touch.py exports in Blender (blender -b -P, or python with bpy)."""
import math, os
import bpy, bmesh
from mathutils import Quaternion
from mathutils.bvhtree import BVHTree
out = os.environ.get('SCULTA_OUT', '/tmp')
print('Blender', bpy.app.version_string)
for who, count in [('Human', 18), ('Demon', 34)]:
    for ext in ['glb', 'fbx']:
        bpy.ops.wm.read_factory_settings(use_empty=True)
        path = f'{out}/garment-{who}.{ext}'
        if ext == 'glb': bpy.ops.import_scene.gltf(filepath=path)
        else: bpy.ops.import_scene.fbx(filepath=path)
        scene = bpy.context.scene
        rigs = [o for o in scene.objects if o.type == 'ARMATURE']
        assert len(rigs) == 1 and len(rigs[0].data.bones) == count, (who, ext, [len(r.data.bones) for r in rigs])
        # Blender's glTF importer may rename a skinned mesh to Mesh_N, so pick the clothes by what they are not.
        clothes = [o for o in scene.objects if o.type == 'MESH' and o.find_armature() and o.name not in ('Body', 'Body.001', 'Mesh_0', 'Bone', 'Eyes', 'Mouth')]
        assert len(clothes) == 2, (who, ext, [o.name for o in clothes])
        for o in clothes:
            name = o.name
            assert o.find_armature() == rigs[0], (who, ext, name)
            # Blender 5.3 skips glTF vertex colors that no material node reads.
            assert ext == 'glb' or o.data.color_attributes, (who, ext, name)
            b = bmesh.new(); b.from_mesh(o.data); bmesh.ops.remove_doubles(b, verts=b.verts, dist=1e-7)
            assert all(e.is_manifold for e in b.edges), (who, ext, name, sum(not e.is_manifold for e in b.edges)); b.free()
            assert all(abs(sum(g.weight for g in v.groups) - 1) < 1e-3 for v in o.data.vertices)
            keys = o.data.shape_keys
            print(who, ext, name, 'ok', len(o.data.polygons), 'faces', len(keys.key_blocks) - 1 if keys else 0, 'bend shapes')
