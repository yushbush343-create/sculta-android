"""Check the actual PBR GLB exported by the sparse-remesh touch test."""
import bpy,sys
bpy.ops.wm.read_factory_settings(use_empty=True)
bpy.ops.import_scene.gltf(filepath=sys.argv[-1])
mesh=next(o for o in bpy.context.scene.objects if o.type=='MESH')
material=mesh.data.materials[0]
nodes=material.node_tree.nodes
shader=next(n for n in nodes if n.type=='BSDF_PRINCIPLED')
for label in ['Base Color','Normal','Roughness','Metallic','Emission Color']:
    assert shader.inputs[label].is_linked,label
assert any(n.type=='UVMAP' and n.uv_map==mesh.data.uv_layers[1].name for n in nodes)
assert len([n for n in nodes if n.type=='TEX_IMAGE'])>=4
print('PASS Blender imports base, normal, roughness, metallic, and emissive connections with UV1')
