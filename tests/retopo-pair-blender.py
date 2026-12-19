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
    axes=(0,1,2) if '--mirrored-xyz' in args else (0,) if '--mirrored' in args else ()
    if axes:
        points={tuple(v.co) for v in bm.verts}
        faces={frozenset(tuple(v.co) for v in f.verts) for f in bm.faces}
        def reflect(p,axis):
            return tuple(-v if i==axis else v for i,v in enumerate(p))
        for axis in axes:
            assert all(reflect(p,axis) in points for p in points)
            assert all(frozenset(reflect(p,axis) for p in face) in faces for face in faces)

    print(f'PASS Blender: torus retains its hole and all {expected} manifold quads')
finally:
    bm.free()
