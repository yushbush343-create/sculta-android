"""Independently test exported Sculta bend samples for nonadjacent intersections."""
import json
import sys
from mathutils import Vector
from mathutils.bvhtree import BVHTree

with open(sys.argv[sys.argv.index('--')+1], encoding='utf-8') as samples:
    rows=json.load(samples)

presets=('average','slim','athletic','heavy','petite','child')
expected={(body,joint,degree) for body in presets
          for joint in ('elbow.L','knee.L') for degree in (100,110,120)}
assert len(rows)==len(expected)
assert {(row['bodyType'],row['joint'],row['degree']) for row in rows}==expected

def intersections(flat,faces):
    vertices=[Vector(flat[i:i+3]) for i in range(0,len(flat),3)]
    tree=BVHTree.FromPolygons(vertices,faces,all_triangles=True)
    face_vertices=list(map(set,faces))
    return [(a,b) for a,b in tree.overlap(tree)
            if a<b and face_vertices[a].isdisjoint(face_vertices[b])]

for row in rows:
    indices=row['indices']
    faces=[indices[i:i+3] for i in range(0,len(indices),3)]
    assert not intersections(row['neutral'],faces), row['bodyType']
    pairs=intersections(row['positions'],faces)
    assert not pairs, (row['bodyType'],row['joint'],row['degree'],pairs[:5])
print(f'PASS {len(rows)} Sculta bend poses without nonadjacent intersections')
