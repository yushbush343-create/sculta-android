"""Check the browser-exported paired torus in an independent OBJ importer."""
import bpy
import bmesh
import sys
bpy.ops.wm.read_factory_settings(use_empty=True)
bpy.ops.wm.obj_import(filepath=sys.argv[-1])
mesh=next(o.data for o in bpy.context.scene.objects if o.type=='MESH')
bm=bmesh.new()
try:
    bm.from_mesh(mesh)
    assert len(bm.faces)==192 and all(len(f.verts)==4 for f in bm.faces)
    assert len(bm.verts)-len(bm.edges)+len(bm.faces)==0
    assert all(e.is_manifold for e in bm.edges)
    print('PASS Blender: paired torus retains its hole and all 192 manifold quads')
finally:
    bm.free()
