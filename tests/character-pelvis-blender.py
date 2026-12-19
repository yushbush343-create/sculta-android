"""Inspect the neutral pelvis and deform the actual browser-exported FBX."""
import bpy
import sys
from mathutils.bvhtree import BVHTree

bpy.ops.wm.read_factory_settings(use_empty=True)
bpy.ops.import_scene.fbx(filepath=sys.argv[-1],use_image_search=False,anim_offset=0)
scene=bpy.context.scene
rig=next(o for o in scene.objects if o.type=='ARMATURE')
body=max((o for o in scene.objects if o.type=='MESH' and o.vertex_groups),key=lambda o:len(o.data.vertices))
assert len(rig.data.bones)==17
points=[body.matrix_world@vertex.co for vertex in body.data.vertices]
low,high=min(p.z for p in points),max(p.z for p in points)
height=high-low
triangles=[tuple(face.vertices) for face in body.data.polygons
           if len(face.vertices)==3 and all(low+.458*height<=points[i].z<=low+.52*height for i in face.vertices)]
assert len(triangles)>=40
tree=BVHTree.FromPolygons(points,triangles,all_triangles=True)
assert not [(i,j) for i,j in tree.overlap(tree) if i<j and set(triangles[i]).isdisjoint(triangles[j])]
def evaluated_points():
    evaluated=body.evaluated_get(bpy.context.evaluated_depsgraph_get())
    mesh=evaluated.to_mesh()
    points=[evaluated.matrix_world@vertex.co for vertex in mesh.vertices]
    evaluated.to_mesh_clear()
    return points
scene.frame_set(0)
before=evaluated_points()
hip=next(b for b in rig.pose.bones if b.name.lower().replace('.','').replace('_','')=='hipl')
hip.rotation_mode='XYZ'
hip.rotation_euler.x=.6
bpy.context.view_layer.update()
after=evaluated_points()
assert sum((a-b).length>.02 for a,b in zip(before,after) if a.z<low+.45*height)>=24
print('PASS Blender: no non-neighbor crossings in the neutral pelvis; thigh rotation deforms the lower skin')
