"""Check the grouped subdivided mesh exported from Sculta in Blender."""
import bpy
import sys

bpy.ops.wm.read_factory_settings(use_empty=True)
bpy.ops.import_scene.gltf(filepath=sys.argv[-1])
(obj,) = (o for o in bpy.context.scene.objects if o.type == 'MESH')
mesh = obj.data
assert len(mesh.polygons) == 128
assert len(mesh.uv_layers) == 2
assert {m.name for m in mesh.materials} == {'Copper dye', 'Pine cloth'}
for slot, material in enumerate(mesh.materials):
    assert sum(p.material_index == slot for p in mesh.polygons) == 64
    nodes = material.node_tree.nodes
    assert any(n.type == 'TEX_IMAGE' for n in nodes)
    uv_names = {n.uv_map for n in nodes if n.type == 'UVMAP'}
    expected = mesh.uv_layers[1 if material.name == 'Pine cloth' else 0].name
    assert uv_names == {expected} or material.name == 'Copper dye' and not uv_names, (material.name, uv_names)
assert all(p.area > 0 for p in mesh.polygons)
print('PASS Blender: 128 subdivided triangles, two ordered materials and both texture UV assignments')
