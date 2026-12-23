"""Inspect the full editor rest-copy export, including the source rig."""
import sys
import bpy
import bmesh
from mathutils.bvhtree import BVHTree

bpy.ops.wm.read_factory_settings(use_empty=True)
bpy.ops.import_scene.gltf(filepath=sys.argv[sys.argv.index('--')+1])
source=next(o for o in bpy.data.objects if o.type=='MESH' and o.find_armature()==bpy.data.objects['Body'])
rest=bpy.data.objects['Body-rest-copy']
assert len(source.vertex_groups)==17 and not rest.vertex_groups
assert len(source.data.polygons)==3612 and len(rest.data.polygons)==57792
assert any('wave' in a.name.lower() for a in bpy.data.actions)
for obj,boundary in [(source,70),(rest,280)]:
    assert obj.data.color_attributes
    bm=bmesh.new()
    bm.from_mesh(obj.data)
    assert sum(e.is_boundary for e in bm.edges)==boundary
    assert all(e.is_boundary or e.is_contiguous for e in bm.edges)
    assert all(f.calc_area()>0 for f in bm.faces)
    tree=BVHTree.FromBMesh(bm)
    bm.faces.ensure_lookup_table()
    pairs=[(a,b) for a,b in tree.overlap(tree) if a<b and set(bm.faces[a].verts).isdisjoint(bm.faces[b].verts)]
    print(obj.name,len(bm.verts),len(bm.faces),len(pairs),'nonadjacent intersections')
    assert not pairs,pairs[:6]
    bm.free()
print('PASS rest-copy geometry and source rig')
