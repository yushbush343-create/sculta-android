"""Check the editor's four-channel multiresolution GLB in Blender."""
import sys
import bpy

bpy.ops.wm.read_factory_settings(use_empty=True)
bpy.ops.import_scene.gltf(filepath=sys.argv[sys.argv.index('--')+1])
mesh=next(o.data for o in bpy.context.scene.objects if o.type=='MESH')
assert len(mesh.uv_layers)==4
assert all(len(layer.data)==len(mesh.loops) for layer in mesh.uv_layers)
for a,b in zip(mesh.uv_layers[0].data,mesh.uv_layers[3].data):
    assert abs(a.uv.x+b.uv.x-1)<1e-6
    assert abs(a.uv.y-b.uv.y)<1e-6
material=mesh.materials[0]
uv_nodes=[n for n in material.node_tree.nodes if n.type=='UVMAP']
assert any(n.uv_map==mesh.uv_layers[3].name for n in uv_nodes)
print('PASS four UV channels and base-color texture on UV3')
