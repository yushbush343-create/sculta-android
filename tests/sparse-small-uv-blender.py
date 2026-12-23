import bpy, sys
bpy.ops.wm.read_factory_settings(use_empty=True)
bpy.ops.import_scene.gltf(filepath=sys.argv[-1])
mesh,=(o.data for o in bpy.context.scene.objects if o.type=='MESH')
assert len(mesh.polygons)==1182
a,b=mesh.uv_layers
assert max(x.uv.x for x in a.data)>1.5
assert min(x.uv.x for x in b.data)<-.5
m=mesh.materials[0]
assert any(x.from_node.type=='UVMAP' and x.from_node.uv_map==b.name and x.to_node.type=='TEX_IMAGE' for x in m.node_tree.links)
print('PASS Blender: both UV islands and UV1 material reopened, 1182 faces')
