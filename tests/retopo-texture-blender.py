"""Check the actual textured voxel-cage GLB exported by Chromium."""
import bpy
import bmesh
import sys

bpy.ops.wm.read_factory_settings(use_empty=True)
bpy.ops.import_scene.gltf(filepath=sys.argv[-1])
original=bpy.data.objects['UVAtlasBox'].data
mesh=bpy.data.objects['UVAtlasBox-textured-quads'].data
assert len(original.polygons)==12 and len(mesh.polygons)==3072
assert len(mesh.uv_layers)==2
links=mesh.materials[0].node_tree.links
base=next(link.from_node for link in links if link.to_socket.name=='Base Color'
          and link.from_node.type=='TEX_IMAGE')
assert tuple(base.image.size)==(48,8)
assert base.inputs['Vector'].links[0].from_node.uv_map==mesh.uv_layers[1].name
atlas=mesh.uv_layers[1].data
charts=set()
for p in mesh.polygons:
    a,b,c=(atlas[i].uv for i in p.loop_indices)
    assigned={int(6*v.x) for v in [a,b,c]}
    assert len(assigned)==1
    charts|=assigned
    assert abs((b.x-a.x)*(c.y-a.y)-(b.y-a.y)*(c.x-a.x))>1e-8
assert charts==set(range(6))

bm=bmesh.new()
try:
    bm.from_mesh(mesh)
    seen={};splits={}
    for v in bm.verts:
        key=tuple(v.co)
        if key in seen:splits[v]=seen[key]
        else:seen[key]=v
    bmesh.ops.weld_verts(bm,targetmap=splits)
    assert all(edge.is_manifold for edge in bm.edges)
    assert len(bm.verts)-len(bm.edges)+len(bm.faces)==2
finally:
    bm.free()
print('PASS Blender: six noncollapsed UV1 atlas islands on the watertight new cage')
