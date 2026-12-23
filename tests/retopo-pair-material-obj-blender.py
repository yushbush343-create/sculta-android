"""Verify a grouped Sculta Quad OBJ without assuming an MTL or textures."""
import bpy
import sys
from collections import defaultdict

bpy.ops.wm.read_factory_settings(use_empty=True)
bpy.ops.wm.obj_import(filepath=sys.argv[-1],use_split_objects=False,use_split_groups=False)
(mesh,)=(obj.data for obj in bpy.context.scene.objects if obj.type=='MESH')
assert len(mesh.polygons)==192
uv=mesh.uv_layers.active.data
slots=defaultdict(list)
for face in mesh.polygons:
    assert len(face.vertices)==4
    slot=mesh.materials[face.material_index].name
    slots[slot].extend(uv[i].uv.x for i in face.loop_indices)
assert set(slots)=={'Sculta_Material_1','Sculta_Material_2'},set(slots)
assert all(len(values)==96*4 for values in slots.values())
a,b=slots['Sculta_Material_1'],slots['Sculta_Material_2']
assert abs(min(a)-.28)<1e-6 and abs(max(a)-.72)<1e-6
assert abs(min(b))<1e-6 and abs(max(b)-1)<1e-6
print('PASS Blender: 192 quads, two named slots, correct corner UV bounds')
