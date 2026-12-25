"""Check the half-size Z-up export created by binary-fbx-touch.py."""
import bpy
import math
bpy.ops.wm.read_factory_settings(use_empty=True)
bpy.ops.import_scene.fbx(filepath='/tmp/Rowan36.fbx',use_image_search=False,anim_offset=0)
scene=bpy.context.scene
rig=next(m for m in scene.objects if m.type=='ARMATURE')
body=max((m for m in scene.objects if m.type=='MESH'),key=lambda m:len(m.vertex_groups))  # outfit meshes carry two groups
assert len(rig.data.bones)==len(body.vertex_groups)==18
assert abs(body.dimensions.x-1.84)<.001
assert any('Look' in action.name for action in bpy.data.actions)
assert {'Hair cards','Cape'}<=set(scene.objects.keys())
for frame in [0,15,30]:
    scene.frame_set(frame)
    angle=math.degrees(rig.pose.bones['head'].matrix.to_quaternion().angle)
    print(frame,angle)
    assert abs(angle-frame*1.5)<.01
