"""Check the browser-exported paired torus in an independent OBJ importer."""
import bpy
import bmesh
import sys
args=sys.argv[sys.argv.index('--')+1:]
expected=int(args[1]) if len(args)>1 else 192
bpy.ops.wm.read_factory_settings(use_empty=True)
bpy.ops.wm.obj_import(filepath=args[0])
mesh=next(o.data for o in bpy.context.scene.objects if o.type=='MESH')
bm=bmesh.new()
try:
    bm.from_mesh(mesh)
    assert len(bm.faces)==expected and all(len(f.verts)==4 for f in bm.faces)
    assert len(bm.verts)-len(bm.edges)+len(bm.faces)==0
    assert all(e.is_manifold for e in bm.edges)
    if '--mirrored' in args:
        points=[tuple(v.co) for v in bm.verts]
        lookup=set(points)
        assert all((-x,y,z) in lookup for x,y,z in points)
        faces={frozenset(tuple(v.co) for v in f.verts) for f in bm.faces}
        assert all(frozenset((-x,y,z) for x,y,z in face) in faces for face in faces)

    print(f'PASS Blender: torus retains its hole and all {expected} manifold quads')
finally:
    bm.free()
