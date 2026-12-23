"""Validate the FBX exported by character-pipeline-touch.py in Blender."""
import bpy
import sys
bpy.ops.wm.read_factory_settings(use_empty=True)
bpy.ops.import_scene.fbx(filepath=sys.argv[sys.argv.index('--') + 1], use_image_search=False, anim_offset=0)
rig=next(o for o in bpy.context.scene.objects if o.type=='ARMATURE')
body=next(o for o in bpy.context.scene.objects if o.type=='MESH' and len(o.vertex_groups)>0)
assert len(rig.data.bones)==18 and len(body.vertex_groups)==17
assert 'wave' in rig.animation_data.action.name
assert bpy.data.objects['Hair'].parent_bone=='head'
shoulder=next(b for b in rig.pose.bones if b.name.lower().replace('.','').replace('_','')=='shoulderl')
angles=[]
for frame in (0,7,15):
 bpy.context.scene.frame_set(frame)
 angles.append(shoulder.matrix_basis.to_quaternion().angle)
assert abs(angles[0])<.01
assert abs(angles[1]-.308332)<.012,angles
assert abs(angles[2]-1.1)<.012,angles
print('PASS: reopened touch export in Blender; 18 bones with Root, 17 weight groups, head-bound hair, eased wave', angles)

for name in ('Eyes','Teeth','Lashes'):
    part=bpy.data.objects.get(name)
    assert part and part.type=='MESH' and part.parent==rig and part.parent_bone=='head', name
    assert part.data.color_attributes, name
assert bpy.data.objects['Hair'].data.color_attributes and bpy.data.objects['Hair'].data.uv_layers
print('PASS: head-bound eyes, teeth, lashes and hair with vertex colors')
