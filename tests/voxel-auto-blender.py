"""Check the fresh torus or capsule cage OBJ independently in Blender."""
import bmesh
import bpy
import sys

bpy.ops.wm.read_factory_settings(use_empty=True)
bpy.ops.wm.obj_import(filepath=sys.argv[-1])
(obj,) = (o for o in bpy.context.scene.objects if o.type == 'MESH')
capsule = sys.argv[-2] == '--capsule'
bm = bmesh.new()
try:
    bm.from_mesh(obj.data)
    assert len(bm.faces) == (552 if capsule else 1346) and all(len(f.verts) == 4 for f in bm.faces)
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
    assert bm.calc_volume(signed=True) > 0
finally:
    bm.free()
print('PASS Blender: 552 connected outward capsule quads' if capsule else
      'PASS Blender: 1,346 connected manifold quads preserve the outward torus and its hole')
