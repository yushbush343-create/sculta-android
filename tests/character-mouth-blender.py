"""Recompute the worst fold each mouth expression adds, using Blender's own
face angles, and check it against scripts/character-mouth-slivers.mjs.

Usage: node scripts/character-mouth-slivers.mjs --blender-samples > /tmp/mouth.jsonl
       blender -b --python-exit-code 1 --python tests/character-mouth-blender.py -- /tmp/mouth.jsonl
"""
import json
import math
import sys

import bpy  # noqa: F401  (import before bmesh when bpy is a module)
import bmesh


def folds(vertices, faces, keep):
    mesh = bpy.data.meshes.new('mouth')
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


worst_by_setting, seen = {}, 0
with open(sys.argv[sys.argv.index('--') + 1], encoding='utf-8') as samples:
    for line in samples:
        s = json.loads(line)
        rest = list(zip(*[iter(s['positions'])] * 3, strict=True))
        faces = list(zip(*[iter(s['indices'])] * 3, strict=True))
        for label, flat in s['targets'].items():
            delta = list(zip(*[iter(flat)] * 3, strict=True))
            keep = {i for i, d in enumerate(delta) if math.hypot(*d) > 1e-6}
            closed = [tuple(a + b for a, b in zip(p, d)) for p, d in zip(rest, delta)]
            before, after = folds(rest, faces, keep), folds(closed, faces, keep)
            worst = max(after[e] - before[e] for e in after)
            assert abs(worst - s['folds'][label]) < 0.1, (s['bodyType'], s['setting'], label, worst, s['folds'][label])
            slot = worst_by_setting.setdefault(str(s['setting']), {})
            slot[label] = max(slot.get(label, 0), worst)
        seen += 1
assert seen == 24, seen
for setting, labels in worst_by_setting.items():
    print(f'setting {setting}: ' + ', '.join(f'{k.split()[0]} {v:.0f}' for k, v in labels.items()))
plus = worst_by_setting['1']
assert plus['Grin'] < 60 and plus['Frown'] < 60 and plus['AA'] < 50, plus
print(f'PASS Blender {bpy.app.version_string} agrees with the JS folds on 24 skins and the +1 face is bounded')
