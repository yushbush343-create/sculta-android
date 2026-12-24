"""Independent Blender imports editor-generated retargeted conventional source + target FBX."""
import bpy,sys,math
bpy.ops.wm.read_factory_settings(use_empty=True);bpy.ops.import_scene.fbx(filepath=sys.argv[-1],use_image_search=False,anim_offset=0)
s=bpy.context.scene;rigs=[o for o in s.objects if o.type=='ARMATURE'];meshes=[o for o in s.objects if o.type=='MESH']
assert len(rigs)==2 and len(meshes)==2 and all(len(o.data.bones)==3 for o in rigs)
assert all(len(o.vertex_groups)==3 and all(abs(sum(g.weight for g in v.groups)-1)<1e-6 for v in o.data.vertices) for o in meshes)
for o in rigs:
 action=next((a for a in bpy.data.actions if o.name in a.name and ('Timeline' if 'Target' in o.name else 'ThirdPartyWalk') in a.name),None)
 assert action is not None,(o.name,[a.name for a in bpy.data.actions]);o.animation_data_create();o.animation_data.action=action
worst=0
for frame in [0,15,30]:
 s.frame_set(frame);bpy.context.view_layer.update()
 for rig in rigs:
  middle=next(b for b in rig.pose.bones if b.parent and b.children);a=math.degrees(middle.matrix_basis.to_quaternion().angle);worst=max(worst,abs(a-60*frame/30))
assert worst<1e-3,worst
print('PASS independent Blender conventional imported source and retargeted target 0/30/60 degree bends; max angle error',worst)
