"""Independently verify authored source + target animation in final editor FBX."""
import bpy,sys,math
bpy.ops.wm.read_factory_settings(use_empty=True);bpy.ops.import_scene.fbx(filepath=sys.argv[-1],use_image_search=False,anim_offset=0)
s=bpy.context.scene
rigs=[o for o in s.objects if o.type=='ARMATURE'];meshes=[o for o in s.objects if o.type=='MESH']
assert sorted(o.name for o in rigs)==['SourceRig','TargetRig'] and len(meshes)==2
assert all(len(o.data.bones)==3 and o.animation_data.action and 'Timeline' in o.animation_data.action.name for o in rigs)
assert all(len(o.vertex_groups)==3 and all(abs(sum(g.weight for g in v.groups)-1)<1e-6 for v in o.data.vertices) for o in meshes)
worst=0
for f in [0,15,30]:
    s.frame_set(f);bpy.context.view_layer.update()
    for rig in rigs:
        middle=next(b for b in rig.pose.bones if b.parent and b.children)
        angle=math.degrees(middle.matrix_basis.to_quaternion().angle)
        expected=55*f/30
        worst=max(worst,abs(angle-expected))
assert worst<1e-3,worst
print('PASS actual editor two armatures + normalized skin + source/target independent Timeline 0/27.5/55deg; max angle error',worst)
