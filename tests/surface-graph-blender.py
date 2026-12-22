"""Inspect the real shader graph export in Blender, without rendering substitutes."""
import os
from pathlib import Path
import bpy

folder=Path(os.environ.get('SCULTA_SURFACE_OUT','/tmp/sculta-surface'))
bpy.ops.wm.read_factory_settings(use_empty=True)
bpy.ops.import_scene.gltf(filepath=str(folder/'graph.glb'))
mesh, = [o.data for o in bpy.context.scene.objects if o.type=='MESH']
assert len(mesh.polygons)==12 and mesh.uv_layers.active
assert all(0<=v<=1 for c in mesh.uv_layers.active.data for v in c.uv)
nodes=mesh.materials[0].node_tree.nodes
bsdf,=[n for n in nodes if n.type=='BSDF_PRINCIPLED']
normal=bsdf.inputs['Normal'].links[0].from_node
assert normal.type=='NORMAL_MAP' and normal.space=='TANGENT'
for kind,socket in [('Base',bsdf.inputs['Base Color']),('Normal',normal.inputs['Color'])]:
    image=socket.links[0].from_node.image
    data=image.pixels[:]
    assert tuple(image.size)==(256,256)
    assert image.colorspace_settings.is_data==(kind=='Normal')
    assert min(data[3::4])>.99
    assert max(data[::4])-min(data[::4])>.04
    if kind=='Normal':
        assert min(data[2::4])>.5
        err=max(abs(sum((data[i+j]*2-1)**2 for j in range(3))-1) for i in range(0,len(data),4))
        assert err<.015
        print('Maximum squared length error',err)
    print('Verified',kind,image.colorspace_settings.name,len(data)//4,'opaque pixels')
# The standalone GLB must let an independent renderer recover direct color,
# tangent normals, packed roughness and metalness. AO uses glTF's red channel.
import json, struct
blob=(folder/'steel.glb').read_bytes()
doc=json.loads(blob[20:20+struct.unpack_from('<I',blob,12)[0]])
mat=doc['materials'][0]
assert 'occlusionTexture' in mat and 'normalTexture' in mat
assert 'metallicRoughnessTexture' in mat['pbrMetallicRoughness']
assert 'TANGENT' in doc['meshes'][0]['primitives'][0]['attributes']
bpy.ops.wm.read_factory_settings(use_empty=True)
bpy.ops.import_scene.gltf(filepath=str(folder/'steel.glb'))
obj, = [o for o in bpy.context.scene.objects if o.type=='MESH']
bsdf, = [n for n in obj.data.materials[0].node_tree.nodes if n.type=='BSDF_PRINCIPLED']
assert all(bsdf.inputs[name].is_linked for name in ('Metallic','Roughness','Normal','Base Color'))
packed=bsdf.inputs['Roughness'].links[0].from_node.inputs[0].links[0].from_node.image
assert packed.colorspace_settings.is_data
p=packed.pixels[:]
assert min(p[2::4])>.99 and .18<min(p[1::4])<max(p[1::4])<.56
print('Verified steel tangent, packed linear roughness and metalness',min(p[1::4]),max(p[1::4]))
