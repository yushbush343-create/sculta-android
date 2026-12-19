"""Verify the editor's actual two-shell output and UV1 material in Blender."""
import bpy
import bmesh
import sys

bpy.ops.wm.read_factory_settings(use_empty=True)
bpy.ops.import_scene.gltf(filepath=sys.argv[-1])
(mesh,)=(obj.data for obj in bpy.context.scene.objects if obj.type=='MESH')
wrapped=sys.argv[-2]=='--wrapped'
if not sys.argv[-2]=='--budget':
    if wrapped:
        assert len(mesh.polygons)<=6000,'Wrapped-shell triangle budget'
    if sys.argv[-2]=='--mixed':
        assert len(mesh.polygons)==2328,'Mixed-cell shell triangle count'
    assert len(mesh.uv_layers)==2
    material=mesh.materials[0]
    base=next(link.from_node for link in material.node_tree.links
              if link.to_socket.name=='Base Color' and link.from_node.type=='TEX_IMAGE')
    assert tuple(base.image.size)==(8,8)
    uv=base.inputs['Vector'].links[0].from_node
    assert uv.type=='UVMAP' and uv.uv_map==mesh.uv_layers[1].name
else:
    assert len(mesh.polygons)<=2400,'Shared triangle budget'

bm=bmesh.new()
try:
    bm.from_mesh(mesh)
    # Weld only exact UV splits, not short edges on the finer lattice.
    seen={}
    targetmap={}
    for vert in bm.verts:
        key=tuple(vert.co)
        if key in seen:
            targetmap[vert]=seen[key]
        else:
            seen[key]=vert
    bmesh.ops.weld_verts(bm,targetmap=targetmap)
    assert all(edge.is_manifold for edge in bm.edges)
    unseen=set(bm.faces)
    result=[]
    while unseen:
        first=unseen.pop()
        queue=[first]
        volume=0
        for face in queue:
            assert len(face.verts)==3
            a,b,c=(v.co for v in face.verts)
            volume+=a.dot(b.cross(c))/6
            for edge in face.edges:
                for other in edge.link_faces:
                    if other in unseen:
                        unseen.remove(other)
                        queue.append(other)
        if wrapped:
            vertices={vert for face in queue for vert in face.verts}
            edges={edge for face in queue for edge in face.edges}
            assert len(vertices)-len(edges)+len(queue)==0,'Each torus hole must survive'
        result.append(volume)
    assert len(result)==2
    small,big=sorted(result)
    if wrapped:
        assert big>0 and abs(small-big/64)<1e-6,result
        print('PASS Blender: both closed torus shells retain their holes and UV1 atlas')
    else:
        assert abs(big-8)<1e-4 and abs(small-(1 if sys.argv[-2]=='--shared' else .25**3))<1e-5,result
        print('PASS Blender: exactly two closed manifold shells with their original volumes')
finally:
    bm.free()
