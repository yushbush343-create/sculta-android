"""Inspect raw triangle pairs without Blender import welding or triangulation."""
import json
import sys
from mathutils.bvhtree import BVHTree

seen = set()
with open(sys.argv[sys.argv.index('--') + 1], encoding='utf-8') as samples:
    for line in samples:
        sample = json.loads(line)
        key = (sample['bodyType'], sample['setting'])
        assert key not in seen
        seen.add(key)
        vertices = list(zip(*[iter(sample['positions'])] * 3, strict=True))
        faces = list(zip(*[iter(sample['indices'])] * 3, strict=True))
        assert vertices and faces
        tree = BVHTree.FromPolygons(vertices, faces, all_triangles=True)
        for a, b in tree.overlap(tree):
            if a < b and set(faces[a]).isdisjoint(faces[b]):
                raise AssertionError((key, faces[a], faces[b]))
assert len(seen) == 24, seen
print('PASS 24 rest skins without nonadjacent triangle intersections')
