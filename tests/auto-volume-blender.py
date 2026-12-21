"""Check in Blender that bend correctives never make posed skin intersect itself.

Usage: node scripts/auto-volume-poses.mjs > /tmp/poses.jsonl
       blender -b --python-exit-code 1 --python tests/auto-volume-blender.py -- /tmp/poses.jsonl
"""
import json
import sys

from mathutils.bvhtree import BVHTree

hits = {}
with open(sys.argv[sys.argv.index('--') + 1], encoding='utf-8') as samples:
    for line in samples:
        s = json.loads(line)
        vertices = list(zip(*[iter(s['positions'])] * 3, strict=True))
        faces = list(zip(*[iter(s['indices'])] * 3, strict=True))
        tree = BVHTree.FromPolygons(vertices, faces, all_triangles=True)
        count = sum(1 for a, b in tree.overlap(tree) if a < b and set(faces[a]).isdisjoint(faces[b]))
        hits[(s['bodyType'], s['joint'], s['bend'], s['degrees'], s['corrected'])] = count
assert len(hits) == 96, len(hits)
worse = [(k, hits[k[:4] + (False,)], v) for k, v in hits.items() if k[4] and v > hits[k[:4] + (False,)]]
assert not worse, worse
clean = sum(1 for k, v in hits.items() if k[4] and v == 0)
print(f'PASS bend correctives add no self-intersections ({clean}/48 corrected poses intersection-free)')
