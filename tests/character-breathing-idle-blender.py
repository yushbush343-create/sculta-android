"""Check actual mesh motion in the breathing-idle GLB and binary FBX."""
import sys

import bpy

path=sys.argv[-1]
bpy.ops.wm.read_factory_settings(use_empty=True)
if path.endswith('.fbx'):
    bpy.ops.import_scene.fbx(filepath=path,use_image_search=False,anim_offset=0)
else:
    bpy.ops.import_scene.gltf(filepath=path)
scene=bpy.context.scene
rig=next(o for o in scene.objects if o.type=='ARMATURE')
body=max((o for o in scene.objects if o.type=='MESH' and o.vertex_groups),key=lambda o:len(o.data.vertices))
assert len(rig.data.bones)==18
assert any('breathing idle' in action.name.lower() for action in bpy.data.actions)

def positions(frame):
    scene.frame_set(frame)
    evaluated=body.evaluated_get(bpy.context.evaluated_depsgraph_get())
    mesh=evaluated.to_mesh()
    points=[evaluated.matrix_world@v.co for v in mesh.vertices]
    evaluated.to_mesh_clear()
    return points

base=positions(0)
mid=positions(round(1.44*scene.render.fps))
end=positions(round(3.6*scene.render.fps)+1)
lo,hi=min(v.z for v in base),max(v.z for v in base)
h=hi-lo
soles=[i for i,v in enumerate(base) if v.z<lo+.012*h]
upper=[i for i,v in enumerate(base) if v.z>lo+.67*h]
assert len(soles)>=48
assert max((base[i]-mid[i]).length for i in soles)<1e-5*h
assert sum((base[i]-mid[i]).length>.001*h for i in upper)>=24
assert max((a-b).length for a,b in zip(base,end))<1e-4*h
print(f'PASS Blender: body breathes, all {len(soles)} sole vertices stay planted, and the loop returns to its start')
