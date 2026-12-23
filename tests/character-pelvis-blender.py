"""Inspect the neutral pelvis and deform the actual browser-exported FBX."""
import bpy
import sys
from mathutils.bvhtree import BVHTree

bpy.ops.wm.read_factory_settings(use_empty=True)
bpy.ops.import_scene.fbx(filepath=sys.argv[-1],use_image_search=False,anim_offset=0)
scene=bpy.context.scene
rig=next(o for o in scene.objects if o.type=='ARMATURE')
body=max((o for o in scene.objects if o.type=='MESH' and o.vertex_groups),key=lambda o:len(o.data.vertices))
assert len(rig.data.bones)==18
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

if "--rigid-soles" in sys.argv[sys.argv.index("--") + 1:]:
    scene.frame_set(0)
    base=evaluated_points()
    sole=[i for i,v in enumerate(points) if v.x>.025*height and v.z<low+.012*height]
    assert len(sole)>=24
    for i in sole:
        weights=[(body.vertex_groups[g.group].name.lower(),g.weight) for g in body.data.vertices[i].groups if g.weight>1e-5]
        assert len(weights)==1 and 'foot' in weights[0][0] and abs(weights[0][1]-1)<1e-6,weights
    foot=next(b for b in rig.pose.bones if b.name.lower().replace('.','').replace('_','')=='footl')
    foot.rotation_mode='XYZ'
    foot.rotation_euler.x=.58
    bpy.context.view_layer.update()
    bent=evaluated_points()
    anchor=sole[0]
    assert any((base[i]-bent[i]).length>.02*height for i in sole)
    error=max(abs((base[i]-base[anchor]).length-(bent[i]-bent[anchor]).length) for i in sole)
    assert error<1e-5*height,error
    print(f'PASS Blender: {len(sole)} sole vertices retain their distances while the ankle moves')
