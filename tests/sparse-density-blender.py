"""Independently check the browser-exported detail-aware cube."""
import bpy
import bmesh
import sys
bpy.ops.wm.read_factory_settings(use_empty=True)
bpy.ops.import_scene.gltf(filepath=sys.argv[-1])
mesh=next(o.data for o in bpy.context.scene.objects if o.type=='MESH')
bm=bmesh.new()
try:
    bm.from_mesh(mesh)
    assert 4 <= len(bm.faces) <= 1000
    assert bm.edges and all(e.is_manifold for e in bm.edges)
    assert abs(bm.calc_volume()-8)<1e-4
    for axis in range(3):
        coordinates=[v.co[axis] for v in bm.verts]
        assert abs(min(coordinates)+1)<.02 and abs(max(coordinates)-1)<.02
    print(f'PASS Blender: {len(bm.faces)} watertight triangles within the original cube bounds and volume')
finally:
    bm.free()
