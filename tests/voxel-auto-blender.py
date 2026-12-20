"""Check the fresh torus or capsule cage OBJ independently in Blender."""
import bmesh
import bpy
import sys

bpy.ops.wm.read_factory_settings(use_empty=True)
bpy.ops.wm.obj_import(filepath=sys.argv[-1])
(obj,) = (o for o in bpy.context.scene.objects if o.type == 'MESH')
limited = sys.argv[-2] == '--limited'
capsule = sys.argv[-2] == '--capsule'
mirror = sys.argv[-2] == '--mirror-x'
bm = bmesh.new()
try:
    bm.from_mesh(obj.data)
    assert len(bm.faces) == (552 if capsule else 650 if mirror else 658 if limited else 1346) and all(len(f.verts) == 4 for f in bm.faces)
    assert all(e.is_manifold and e.is_contiguous for e in bm.edges)
    assert len(bm.verts) - len(bm.edges) + len(bm.faces) == (2 if capsule else 0)
    queue = [next(iter(bm.verts))]
    seen = set(queue)
    for v in queue:
        for edge in v.link_edges:
            nxt = edge.other_vert(v)
            if nxt not in seen:
                seen.add(nxt)
                queue.append(nxt)
    assert len(seen) == len(bm.verts)
    if mirror:
        def key(co):
            return tuple(round(v,6) for v in co)
        points={key(v.co) for v in bm.verts}
        assert {(-x,y,z) for x,y,z in points}==points
        def ring(points):
            return min(tuple(points[i:]+points[:i]) for i in range(4))
        faces={ring([key(v.co) for v in f.verts]) for f in bm.faces}
        assert {ring([(-x,y,z) for x,y,z in reversed(face)]) for face in faces}==faces
    assert bm.calc_volume(signed=True) > 0
finally:
    bm.free()
print('PASS Blender: 658 manifold quads under budget' if limited else 'PASS Blender: 552 connected outward capsule quads' if capsule else
      'PASS Blender: 650 closed fitted torus quads with exact X reflection' if mirror else
      'PASS Blender: 1,346 connected manifold quads preserve the outward torus and its hole')
