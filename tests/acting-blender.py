"""Run after acting-touch.py with Blender 4.3 in background mode."""
import bpy

bpy.ops.wm.read_factory_settings(use_empty=True)
bpy.ops.import_scene.gltf(filepath='/tmp/Face33.glb')
mesh=next(o for o in bpy.context.scene.objects if o.type=='MESH')
keys=mesh.data.shape_keys
assert len(keys.key_blocks)==11 and not mesh.data.validate()
assert len(bpy.data.actions)==2
keys.animation_data.action=next(a for a in bpy.data.actions if 'Voice' in a.name)

def sample(time):
    scene=bpy.context.scene
    frame=time*scene.render.fps/scene.render.fps_base
    scene.frame_set(int(frame),subframe=frame-int(frame))
    return {k.name:k.value for k in keys.key_blocks}

blink=sample(.1)
assert blink['Blink L']>.99 and blink['Blink R']>.99
speech=sample(.5)
assert speech['AA']>.8 and speech['Blink L']<.01
assert abs(speech['Smile jaw correction']-speech['Grin']*speech['AA'])<.001
assert sample(1)['AA']<.01
print('PASS ten facial targets, blink and voice keys')
