"""Check the exact UV1 GLB exported from the sparse-remesh touch fixture."""
import bpy,sys
bpy.ops.wm.read_factory_settings(use_empty=True)
bpy.ops.import_scene.gltf(filepath=sys.argv[-1])
mesh=next(o for o in bpy.context.scene.objects if o.type=='MESH')
uv_layers=mesh.data.uv_layers
assert len(uv_layers)==2
nodes=[n for material in mesh.data.materials for n in material.node_tree.nodes]
tex=next(n for n in nodes if n.type=='TEX_IMAGE')
uv=next(n for n in nodes if n.type=='UVMAP')
assert uv.uv_map==uv_layers[1].name
assert any(link.from_node==uv and link.to_node==tex for material in mesh.data.materials for link in material.node_tree.links)
assert tex.image and tex.image.size[0]==48 and tex.image.size[1]==8
print('PASS Blender uses the second UV set for the embedded 48×8 base image')
