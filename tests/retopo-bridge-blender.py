"""Check that bridge quads exported by the touch editor form one oriented strip."""
import bpy
import sys

path, count = sys.argv[-2:]
count = int(count)
bpy.ops.wm.read_factory_settings(use_empty=True)
bpy.ops.wm.obj_import(filepath=path)
(obj,) = (o for o in bpy.context.scene.objects if o.type == 'MESH')
mesh = obj.data
assert len(mesh.polygons) == count
assert all(len(p.vertices) == 4 and p.area > 0 for p in mesh.polygons)
uses = {}
for face in mesh.polygons:
    vertices = list(face.vertices)
    for a, b in zip(vertices, vertices[1:] + vertices[:1]):
        uses.setdefault(tuple(sorted((a, b))), []).append((face.index, a, b))
neighbors = [set() for _ in mesh.polygons]
for v in uses.values():
    assert len(v) <= 2
    if len(v) == 2:
        (f, a, b), (g, c, d) = v
        assert (a, b) == (d, c)
        neighbors[f].add(g)
        neighbors[g].add(f)
queue = [0]
seen = set(queue)
for face in queue:
    for other in neighbors[face] - seen:
        seen.add(other)
        queue.append(other)
assert len(seen) == count
assert all(p.normal.dot(mesh.polygons[0].normal) > .99 for p in mesh.polygons)
print(f'PASS Blender: {count} connected quads with consistently wound bridge edges')
