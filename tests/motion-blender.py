"""Run after motion-touch.py with blender -b --python-exit-code 1 -P tests/motion-blender.py."""
import bpy,math
for name,times,expected in [('source',[0,.5,1],[0,45,90]),('edited',[0,1,1.5,2],[0,0,0,90]),('target',[0,1,1.5,2],[0,0,0,90])]:
 bpy.ops.wm.read_factory_settings(use_empty=True)
 bpy.ops.import_scene.gltf(filepath='/tmp/'+name+'32.glb')
 rig=next(o for o in bpy.context.scene.objects if o.type=='ARMATURE')
 b=next(b for b in rig.pose.bones if 'elbowL' in b.name.replace('.',''))
 samples=[]
 for t in times:
  bpy.context.scene.frame_set(round(t*bpy.context.scene.render.fps))
  samples.append(round(math.degrees(b.matrix_basis.to_quaternion().angle),3))
 print(name,samples)
 assert all(abs(x-y)<.02 for x,y in zip(samples,expected))
print('PASS angular checks')
