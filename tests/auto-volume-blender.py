"""Check in Blender that bend shapes keep posed limb skin from crossing itself.

Usage: node scripts/auto-volume-poses.mjs > /tmp/poses.jsonl
       blender -b --python-exit-code 1 --python tests/auto-volume-blender.py -- /tmp/poses.jsonl
"""
import json
import sys

from mathutils.bvhtree import BVHTree

limb_hits, all_hits = {}, {}
with open(sys.argv[sys.argv.index('--') + 1], encoding='utf-8') as samples:
    for line in samples:
        s = json.loads(line)
        vertices = list(zip(*[iter(s['positions'])] * 3, strict=True))
        faces = list(zip(*[iter(s['indices'])] * 3, strict=True))
        limb = set(s['limb'])
        tree = BVHTree.FromPolygons(vertices, faces, all_triangles=True)
        pairs = [(a, b) for a, b in tree.overlap(tree) if a < b and set(faces[a]).isdisjoint(faces[b])]
        key = (s['bodyType'], s['joint'], s['bend'], s['degrees'], s['corrected'])
        all_hits[key] = len(pairs)
        limb_hits[key] = sum(1 for a, b in pairs if a in limb and b in limb)
assert len(all_hits) == 216, len(all_hits)
dirty = [(k, v) for k, v in limb_hits.items() if k[4] and v]
assert not dirty, dirty
worse = [(k, all_hits[k[:4] + (False,)], v) for k, v in all_hits.items() if k[4] and v > all_hits[k[:4] + (False,)]]
assert not worse, worse
before = sum(1 for k, v in limb_hits.items() if not k[4] and v)
other = sum(1 for k, v in all_hits.items() if k[4] and v)
print(f'PASS 108/108 corrected poses keep the limb skin intersection-free '
      f'(linear blending: {before}/108 poses cross); {other} corrected poses touch another part, none more than before')
