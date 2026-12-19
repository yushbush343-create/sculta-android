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
assert len(rig.data.bones)==17
print(f'PASS Blender: {checks} neutral shoulder-region faces had no non-neighbor crossings; the wave deformed the joined arm')
