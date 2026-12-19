"""Verify that the touch-editor inserted loop uses one shared edge."""
import sys

import bmesh
import bpy

bpy.ops.wm.read_factory_settings(use_empty=True)
bpy.ops.wm.obj_import(filepath=sys.argv[-1])
obj, = (o for o in bpy.context.scene.objects if o.type == "MESH")
bm = bmesh.new()
try:
    bm.from_mesh(obj.data)
    assert len(bm.verts) == 6 and len(bm.faces) == 2
    assert all(len(face.verts) == 4 for face in bm.faces)
    assert sum(e.is_manifold for e in bm.edges) == 1
    assert sum(e.is_boundary for e in bm.edges) == 6
    assert len(bm.verts) - len(bm.edges) + len(bm.faces) == 1
    print("PASS Blender: two quads share the inserted edge without a T-junction")
finally:
    bm.free()
