"""Verify the editor's augmented quad strip OBJ in Blender."""
import bpy
import bmesh
import sys

bpy.ops.wm.read_factory_settings(use_empty=True)
bpy.ops.wm.obj_import(filepath=sys.argv[-1])
(mesh,)=(obj.data for obj in bpy.context.scene.objects if obj.type=='MESH')
bm=bmesh.new()
try:
    bm.from_mesh(mesh)
    assert len(bm.faces)==3 and all(len(face.verts)==4 and face.calc_area()>0 for face in bm.faces)
    assert len(bm.verts)==8 and len(bm.edges)==10
    assert sum(edge.is_boundary for edge in bm.edges)==8
    assert sum(edge.is_manifold and edge.is_contiguous for edge in bm.edges)==2
    normal=next(iter(bm.faces)).normal
    assert all(face.normal.dot(normal)>.999 for face in bm.faces)
    print('PASS Blender: three consistently wound quads share two interior edges')
finally:
    bm.free()
