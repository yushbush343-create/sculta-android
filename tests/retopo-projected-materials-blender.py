"""Check a live projected material cage exported after reopening the project."""
import bpy
import sys
from collections import Counter

bpy.ops.wm.read_factory_settings(use_empty=True)
bpy.ops.import_scene.gltf(filepath=sys.argv[-1])
mesh=bpy.data.objects['UVAtlasBox-painted-quads'].data
assert len(mesh.polygons)==3072
assert len(mesh.materials)==2
counts=Counter(p.material_index for p in mesh.polygons)
assert counts=={0:1536,1:1536},counts
edges=Counter()
for p in mesh.polygons:
    for a,b in p.edge_keys:
        ends=(tuple(mesh.vertices[a].co),tuple(mesh.vertices[b].co))
        edges[tuple(sorted(ends))]+=1
assert set(edges.values())=={2}
print('PASS Blender: 3,072 watertight triangles with two intact material assignments')
