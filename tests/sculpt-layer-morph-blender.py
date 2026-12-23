"""Verify a standalone sculpt layer morph and its animation in Blender."""
import bpy
import sys

bpy.ops.wm.read_factory_settings(use_empty=True)
path=sys.argv[-1]
if path.endswith('.fbx'):
    bpy.ops.import_scene.fbx(filepath=path,use_image_search=False,anim_offset=0)
else:
    bpy.ops.import_scene.gltf(filepath=path)
scene=bpy.context.scene
(obj,)=(o for o in scene.objects if o.type=='MESH')
keys=obj.data.shape_keys
assert keys and len(keys.key_blocks)==2
assert keys.key_blocks[1].name=='Layer 1'
data=keys.animation_data
assert data
actions=[s.action for track in data.nla_tracks for s in track.strips if s.action]
if data.action:actions.insert(0,data.action)
action=next(a for a in actions if 'Layer 1 preview' in a.name)
for track in data.nla_tracks:track.mute=True
data.action=action
def sample(time):
    scene.frame_set(round(scene.render.fps*time))
    mesh=obj.evaluated_get(bpy.context.evaluated_depsgraph_get())
    geometry=mesh.to_mesh()
    points=[v.co.copy() for v in geometry.vertices]
    mesh.to_mesh_clear()
    return points
a,b,c=sample(0),sample(.5),sample(1)
assert max((p-q).length for p,q in zip(a,b))>.005
assert max((p-q).length for p,q in zip(a,c))<1e-6
print('PASS Blender: sculpt morph animates away from its neutral shape and returns')
