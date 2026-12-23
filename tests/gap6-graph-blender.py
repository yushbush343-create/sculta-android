"""Run after gap6-graph-touch.py. Compare Blender world positions with the authored hinge."""
import bpy
from mathutils import Vector

bpy.ops.wm.read_factory_settings(use_empty=True)
scene = bpy.context.scene
scene.render.fps = 32
bpy.ops.import_scene.gltf(filepath="/tmp/g6-hinge.glb")
for clip, travel in [('BVH',1), ('Sequence: Clean Mix',0), ('Sequence: Mix',.75)]:
    for obj in scene.objects:
        anim = obj.animation_data
        if anim:
            anim.use_nla = False
            anim.action = anim.nla_tracks[clip].strips[0].action
    # GLB Y-up becomes Blender Z-up. Check the original frame times in world space.
    for frame, points in enumerate([
        [(1,2,3),(1,4,3),(1,5,3)],
        [(3,2,2),(1,2,2),(0,2,2)],
        [(3,3,2),(3,3,4),(4,3,4)]
    ]):
        scene.frame_set(frame*2)
        for name, (x,y,z) in zip(('Base','Hinge','EndSite_2'),points):
            expected = Vector((x-(points[0][0]-1)*(1-travel), -z+(points[0][2]-3)*(1-travel), y))
            actual = scene.objects[name].matrix_world.translation
            assert (actual-expected).length < 1e-5, (clip, frame, name, actual, expected)
    print('PASS', clip)
