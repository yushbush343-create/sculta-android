"""Inspect arbitrary non-keyed bends without altering either published export."""
import bpy
import json
import math
import sys

args=sys.argv[sys.argv.index('--')+1:]
path=args[-1]
label='rawCage' if '--raw' in args else 'fittedCage'
bpy.ops.wm.read_factory_settings(use_empty=True)
if path.endswith('.fbx'):
    bpy.ops.import_scene.fbx(filepath=path,use_image_search=False,anim_offset=0)
else:
    bpy.ops.import_scene.gltf(filepath=path)
scene=bpy.context.scene
objects=[o for o in scene.objects if o.type=='MESH' and o.vertex_groups]
source=next(o for o in objects if len(o.data.polygons)!=4148)
cage=next(o for o in objects if len(o.data.polygons)==4148)

def armature(mesh):
    return next(m.object for m in mesh.modifiers if m.type=='ARMATURE')

def points(mesh):
    evaluated=mesh.evaluated_get(bpy.context.evaluated_depsgraph_get())
    data=evaluated.to_mesh()
    try:return [v.co.copy() for v in data.vertices]
    finally:evaluated.to_mesh_clear()

def state(mesh,rig):
    rig.animation_data_clear()
    for bone in rig.pose.bones:bone.matrix_basis.identity()
    scene.frame_set(0);bpy.context.view_layer.update()
    return points(mesh)

def summary(mesh,before,after):
    moved=sum((a-b).length>.002 for a,b in zip(before,after))
    mesh.data.calc_loop_triangles()
    affected=0;min_area_ratio=math.inf;max_area_ratio=0
    for face in mesh.data.loop_triangles:
        a,b,c=face.vertices
        initial=(before[b]-before[a]).cross(before[c]-before[a]).length
        if initial<=1e-10 or max((before[i]-after[i]).length for i in face.vertices)<.002:continue
        ratio=(after[b]-after[a]).cross(after[c]-after[a]).length/initial
        min_area_ratio=min(min_area_ratio,ratio);max_area_ratio=max(max_area_ratio,ratio);affected+=1
    assert moved>24 and affected>24
    assert all(math.isfinite(v) for p in after for v in p)
    assert min_area_ratio>1e-3 and max_area_ratio<15,(min_area_ratio,max_area_ratio)
    return {'moved':moved,'movedFaces':affected,'minAreaRatio':min_area_ratio,'maxAreaRatio':max_area_ratio}

result={}
for mesh,other in [(source,cage),(cage,source)]:
    rig,other_rig=armature(mesh),armature(other)
    assert rig!=other_rig
    neutral=state(mesh,rig);other_neutral=state(other,other_rig)
    elbow=next(b for b in rig.pose.bones if b.name.split('_',1)[0]=='elbowL')
    elbow.rotation_mode='XYZ'
    elbow.rotation_euler.z=math.radians(100)
    bpy.context.view_layer.update()
    result['source' if mesh==source else label]=summary(mesh,neutral,points(mesh))
    assert max((a-b).length for a,b in zip(points(other),other_neutral))<1e-7
    elbow.rotation_euler.z=0;bpy.context.view_layer.update()
    assert max((a-b).length for a,b in zip(points(mesh),neutral))<1e-7
print('PASS '+label+' 100-degree bend',json.dumps(result))
