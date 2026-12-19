"""Replay SCULTA_SPATIAL_PATH queries in Blender, without emulating brush deformation."""
import json
import sys
from mathutils.kdtree import KDTree

with open(sys.argv[sys.argv.index('--') + 1], encoding='utf8') as stream:
    records = json.load(stream)

assert [record['brush'] for record in records] == ['draw', 'grab', 'clay']
for record in records:
    samples = record['samples']
    assert samples
    for sample in samples:
        xyz = sample['positions']
        assert len(xyz) % 3 == 0
        tree = KDTree(len(xyz) // 3)
        for offset in range(0, len(xyz), 3):
            tree.insert(xyz[offset:offset + 3], offset // 3)
        tree.balance()
        radius = sample['radius']
        hits = tree.find_range(sample['center'], radius)
        selected = sorted(index for _, index, distance in hits if distance < radius)
        assert selected == sample['ids'], (record['brush'], set(selected) ^ set(sample['ids']))
    print('MATCHED', record['brush'], len(samples))
