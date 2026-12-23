"""Check the actual textured voxel-cage GLB exported by Chromium."""
import bpy
import bmesh
import sys

bpy.ops.wm.read_factory_settings(use_empty=True)
bpy.ops.import_scene.gltf(filepath=sys.argv[-1])
original=bpy.data.objects['UVAtlasBox'].data
untextured='--untextured' in sys.argv[sys.argv.index('--')+1:]
mesh=bpy.data.objects['UVAtlasBox-painted-quads' if untextured else 'UVAtlasBox-textured-quads'].data
assert len(original.polygons)==12 and len(mesh.polygons)==3072
assert len(mesh.uv_layers)==(0 if untextured else 2)
material=mesh.materials[0]
shader=next(n for n in material.node_tree.nodes if n.type=='BSDF_PRINCIPLED')
def upstream(socket,seen=None):
    if seen is None:seen=set()
    for link in socket.links:
        node=link.from_node
        if node in seen:continue
        seen.add(node)
        for sub in node.inputs:upstream(sub,seen)
    return seen
color_nodes=upstream(shader.inputs['Base Color'])
if untextured:
    assert not any(node.type=='TEX_IMAGE' for node in color_nodes)
else:
    base=next(node for node in color_nodes if node.type=='TEX_IMAGE')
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
if '--rgba' in sys.argv[sys.argv.index('--')+1:]:
    assert any(n.type in {'VERTEX_COLOR','ATTRIBUTE'} for n in color_nodes)
    assert any(n.type in {'VERTEX_COLOR','ATTRIBUTE'} for n in upstream(shader.inputs['Alpha']))
    attr=mesh.color_attributes.active_color
    assert attr and len(attr.data)>1000
    values=[tuple(item.color) for item in attr.data]
    assert all(abs(v[2]-.35)<.02 for v in values)
    alphas=[v[3] for v in values]
    assert abs(min(alphas)-.2)<.015 and abs(max(alphas)-.7)<.015
    assert max(v[0] for v in values)>.95 and min(v[0] for v in values)<.05
    print('PASS projected RGBA kept color gradients and the full authored alpha range')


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
print('PASS Blender: watertight painted cage without texture' if untextured else
      'PASS Blender: six noncollapsed UV1 atlas islands on the watertight new cage')
