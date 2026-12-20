"""Recompute closed-lid folds in Blender, independently of the JS metric.

Usage: node scripts/character-lid-crease.mjs --blender-samples > /tmp/lids.jsonl
       blender -b --python-exit-code 1 --python tests/character-lid-blender.py -- /tmp/lids.jsonl
"""
import json
import math
import sys

import bpy  # noqa: F401  (must precede bmesh when bpy is a module)
import bmesh


def folds(vertices, faces, keep):
    mesh = bpy.data.meshes.new('lid')
    mesh.from_pydata(vertices, [], faces)
    bm = bmesh.new()
    bm.from_mesh(mesh)
    out = {}
    for edge in bm.edges:
        if len(edge.link_faces) == 2 and (edge.verts[0].index in keep or edge.verts[1].index in keep):
            out[tuple(sorted(v.index for v in edge.verts))] = math.degrees(edge.calc_face_angle())
    bm.free()
    bpy.data.meshes.remove(mesh)
    return out


seen, corner_max, worst_max, corner_sum, worst_sum = 0, 0.0, 0.0, 0.0, 0.0
with open(sys.argv[sys.argv.index('--') + 1], encoding='utf-8') as samples:
    for line in samples:
        s = json.loads(line)
        rest = list(zip(*[iter(s['positions'])] * 3, strict=True))
        faces = list(zip(*[iter(s['indices'])] * 3, strict=True))
        middle = (s['left'][0] + s['right'][0]) / 2
        for side in (0, 1):
            ring, supports = s['eyeRims'][side], s['eyeSupports'][side]
            delta = list(zip(*[iter(s['blink'][side])] * 3, strict=True))
            closed = [tuple(a + b for a, b in zip(p, d)) for p, d in zip(rest, delta)]
            patch = set(ring) | {v for pair in supports for v in pair}
            nose = min(ring, key=lambda i: abs(rest[i][0] - middle))
            star = {nose, *supports[ring.index(nose)]}
            before, after = folds(rest, faces, patch), folds(closed, faces, patch)
            corner = max(a for e, a in after.items() if star & set(e))
            worst = max(after[e] - before[e] for e in after)
            corner_max, worst_max = max(corner_max, corner), max(worst_max, worst)
            corner_sum, worst_sum, seen = corner_sum + corner, worst_sum + worst, seen + 1
assert seen == 48, seen
print(f'{seen} closures: nose corner fold mean {corner_sum / seen:.1f} max {corner_max:.1f}; '
      f'worst added fold mean {worst_sum / seen:.1f} max {worst_max:.1f} deg (Blender {bpy.app.version_string})')
assert corner_max < 75 and corner_sum / seen < 55, 'nose corner fold too sharp'
assert worst_max < 110 and worst_sum / seen < 75, 'blink adds too sharp a fold'
print('PASS Blender confirms bounded closed-lid folds')
