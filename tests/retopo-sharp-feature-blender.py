"""Verify the editor-exported sharp-feature cube in Blender."""
import sys

import bmesh
import bpy
from mathutils import Vector
from mathutils.bvhtree import BVHTree

bpy.ops.wm.read_factory_settings(use_empty=True)
bpy.ops.wm.obj_import(filepath=sys.argv[-1])
body, = (obj for obj in bpy.context.scene.objects if obj.type == "MESH")
mesh = body.data
bm = bmesh.new()
try:
    bm.from_mesh(mesh)
    assert len(bm.faces) == 1536 and all(len(f.verts) == 4 for f in bm.faces)
    assert len(bm.verts) - len(bm.edges) + len(bm.faces) == 2
    assert all(e.is_manifold for e in bm.edges)
    assert 7.6 < bm.calc_volume() < 8.1, bm.calc_volume()
    corners = [Vector((x,y,z)) for x in (-1,1) for y in (-1,1) for z in (-1,1)]
    errors = [min((v.co - p).length for v in bm.verts) for p in corners]
    assert max(errors) < .01, errors
    vertices = [v.co for v in mesh.vertices]
    faces = [tuple(f.vertices) for f in mesh.polygons]
    tree = BVHTree.FromPolygons(vertices, faces)
    overlaps = [(a,b) for a,b in tree.overlap(tree) if a<b and set(faces[a]).isdisjoint(faces[b])]
    assert not overlaps, overlaps[:5]
    print(f"PASS Blender: closed non-intersecting 1536-quad cube, max corner error {max(errors):.5f}")
finally:
    bm.free()
