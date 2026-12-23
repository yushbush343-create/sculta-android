"""Check the neutral shoulder sockets and the animated wave in the exported FBX."""
import bpy
import sys
from mathutils.bvhtree import BVHTree

bpy.ops.wm.read_factory_settings(use_empty=True)
bpy.ops.import_scene.fbx(filepath=sys.argv[-1],use_image_search=False,anim_offset=0)
scene=bpy.context.scene
rig=next(o for o in scene.objects if o.type=='ARMATURE')
body=max((o for o in scene.objects if o.type=='MESH' and o.vertex_groups),key=lambda o:len(o.data.vertices))
points=[body.matrix_world@v.co for v in body.data.vertices]
low,high=min(p.z for p in points),max(p.z for p in points)
height=high-low
checks=0
for sign in (-1,1):
    faces=[tuple(f.vertices) for f in body.data.polygons if len(f.vertices)==3
           and all(low+.755*height<=points[i].z<=low+.86*height and
                   .055*height<=sign*points[i].x<=.195*height for i in f.vertices)]
    assert len(faces)>=20,(len(faces),sign)
    tree=BVHTree.FromPolygons(points,faces,all_triangles=True)
    crossings=[(a,b) for a,b in tree.overlap(tree) if a<b and set(faces[a]).isdisjoint(faces[b])]
    assert not crossings,(sign,len(crossings))
    checks+=len(faces)

def positions(frame):
    scene.frame_set(frame)
    mesh=body.evaluated_get(bpy.context.evaluated_depsgraph_get())
    geometry=mesh.to_mesh()
    result=[mesh.matrix_world@v.co for v in geometry.vertices]
    mesh.to_mesh_clear()
    return result
p,q=positions(0),positions(15)
assert sum((a-b).length>.015 for a,b in zip(p,q) if .08*height<abs(a.x)<.23*height and a.z>low+.73*height)>=12
assert len(rig.data.bones)==18
print(f'PASS Blender: {checks} neutral shoulder-region faces had no non-neighbor crossings; the wave deformed the joined arm')

if "--profiled-hands" in sys.argv[sys.argv.index("--") + 1:]:
    inspected=0
    for sign in (-1,1):
        tip=max(sign*point.x for point in points)
        def extents(offset):
            band=[point for point in points if abs(sign*point.x-(tip-offset*height))<height*.003]
            assert len(band)==12,(offset,sign,len(band))
            return max(v.z for v in band)-min(v.z for v in band),max(v.y for v in band)-min(v.y for v in band)
        palm=extents(.068)
        wrist=extents(.1)
        end=extents(0)
        assert palm[0]>wrist[0] and palm[0]>palm[1]*1.7 and end[0]<palm[0],(palm,wrist,end)
        hand=[tuple(f.vertices) for f in body.data.polygons if len(f.vertices)==3
              and all(sign*points[i].x>=tip-.105*height for i in f.vertices)]
        assert len(hand)>50
        tree=BVHTree.FromPolygons(points,hand,all_triangles=True)
        crossings=[(a,b) for a,b in tree.overlap(tree) if a<b and set(hand[a]).isdisjoint(hand[b])]
        assert not crossings,(sign,len(crossings))
        inspected+=len(hand)
    print(f'PASS Blender: two tapered wrists and flattened palms; {inspected} hand faces without neutral non-neighbor crossings')

if "--rigid-palms" in sys.argv[sys.argv.index("--") + 1:]:
    # The left palm is carried by one bone; wrist blend lives farther back.
    tip=max(v.x for v in points)
    palm=[i for i,v in enumerate(points) if v.x>=tip-.038*height]
    assert len(palm)>=24
    for i in palm:
        weights=[(body.vertex_groups[g.group].name.lower(),g.weight) for g in body.data.vertices[i].groups if g.weight>1e-5]
        assert len(weights)==1 and 'hand' in weights[0][0] and abs(weights[0][1]-1)<1e-6,weights
    anchor=palm[0]
    assert any((p[i]-q[i]).length>.02*height for i in palm)
    assert max(abs((p[i]-p[anchor]).length-(q[i]-q[anchor]).length) for i in palm)<1e-5*height
    print(f'PASS Blender: {len(palm)} palm vertices retain their pairwise distances while the animated arm moves')

if "--thumbs" in sys.argv[sys.argv.index("--") + 1:]:
    for sign in (-1,1):
        tip=max(sign*point.x for point in points)
        thumb=[i for i,v in enumerate(points) if sign*v.x>=tip-.077*height and abs(v.y)>.032*height]
        assert len(thumb)>=10,(sign,len(thumb))
        hand=[tuple(f.vertices) for f in body.data.polygons if len(f.vertices)==3
              and all(sign*points[i].x>=tip-.105*height for i in f.vertices)]
        assert len(hand)>90
        tree=BVHTree.FromPolygons(points,hand,all_triangles=True)
        intersections=[(a,b) for a,b in tree.overlap(tree) if a<b and set(hand[a]).isdisjoint(hand[b])]
        assert not intersections,(sign,len(intersections))
        anchor=thumb[0]
        assert max(abs((p[i]-p[anchor]).length-(q[i]-q[anchor]).length) for i in thumb)<1e-5*height
    print('PASS Blender: attached thumbs have no neutral hand crossings and stay rigid during the wave')
