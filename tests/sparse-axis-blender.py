"""Validate the exported long solid after the worker selects its Y scan direction."""
import bpy
import bmesh
import sys

bpy.ops.wm.read_factory_settings(use_empty=True)
bpy.ops.import_scene.gltf(filepath=sys.argv[-1])
(obj,)=(o for o in bpy.context.scene.objects if o.type=='MESH')
bm=bmesh.new()
try:
    bm.from_mesh(obj.data)
    assert bm.faces and all(e.is_manifold for e in bm.edges)
    assert len(bm.verts)-len(bm.edges)+len(bm.faces)==2
    alternate=sys.argv[-2]=='--alternate'
    assert abs(bm.calc_volume()-(16 if alternate else .7*3.8*.9))<1e-4
    points=[obj.matrix_world@v.co for v in bm.verts]
    dx,dy,dz=[max(p[i] for p in points)-min(p[i] for p in points) for i in range(3)]
    assert (dx>3.7 and 1.8<dy<2.2 and 1.8<dz<2.2) if alternate else (dz>3.5 and dx<1 and dy<1.2)
    print('PASS Blender: scanned result is closed, with its long axis and volume preserved')
finally:
    bm.free()
