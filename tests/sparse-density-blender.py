"""Independently check the browser-exported detail-aware cube."""
import bpy
import bmesh
import sys
bpy.ops.wm.read_factory_settings(use_empty=True)
bpy.ops.import_scene.gltf(filepath=sys.argv[-1])
mesh=next(o.data for o in bpy.context.scene.objects if o.type=='MESH')
textured=sys.argv[-2]=='--uv1'
if textured:
    assert len(mesh.uv_layers)==2
    links=mesh.materials[0].node_tree.links
    tex=next(link.from_node for link in links if link.to_socket.name=='Base Color'
             and link.from_node.type=='TEX_IMAGE')
    assert tuple(tex.image.size)==(48,8)
    uv=tex.inputs['Vector'].links[0].from_node
    assert uv.type=='UVMAP' and uv.uv_map==mesh.uv_layers[1].name
bm=bmesh.new()
try:
    bm.from_mesh(mesh)
    if textured:
        seen={}
        splits={}
        for v in bm.verts:
            key=tuple(v.co)
            if key in seen:splits[v]=seen[key]
            else:seen[key]=v
        bmesh.ops.weld_verts(bm,targetmap=splits)
    cap=12000 if sys.argv[-2]=='--full-grid' else 1300 if textured else 1000
    assert 4 <= len(bm.faces) <= cap
    assert bm.edges and all(e.is_manifold for e in bm.edges)
    assert abs(bm.calc_volume()-8)<1e-4
    for axis in range(3):
        coordinates=[v.co[axis] for v in bm.verts]
        assert abs(min(coordinates)+1)<.02 and abs(max(coordinates)-1)<.02
    print(f'PASS Blender: {len(bm.faces)} watertight triangles within the original cube bounds and volume')
finally:
    bm.free()
