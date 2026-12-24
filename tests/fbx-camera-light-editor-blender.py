import bpy,sys,math
from mathutils import Vector
bpy.ops.wm.read_factory_settings(use_empty=True)
bpy.ops.import_scene.fbx(filepath=sys.argv[-1],use_image_search=False,anim_offset=0)
s=bpy.context.scene
assert len([o for o in s.objects if o.type=='CAMERA'])==1
assert len([o for o in s.objects if o.type=='LIGHT'])==2
cam=s.objects['ImportedCamera']; point=s.objects['ImportedPoint']; spot=s.objects['ImportedSpot']
assert point.data.type=='POINT' and abs(point.data.energy-.8)<1e-6
assert spot.data.type=='SPOT' and abs(spot.data.spot_size-.8)<1e-6 and abs(spot.data.spot_blend-.25)<1e-6
assert abs(math.degrees(2*math.atan(cam.data.sensor_height/(2*cam.data.lens)))-50)<1e-5
for t in [0,.5,1]:
 s.frame_set(round(s.render.fps*t)); bpy.context.view_layer.update()
 got=cam.matrix_world.translation; want=Vector((t,-5+t,2)); print(t,tuple(got),(got-want).length)
 assert (got-want).length<1e-5
print('PASS browser exported FBX actual Blender camera pan and point/spot parameters')
