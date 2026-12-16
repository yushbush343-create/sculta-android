"""Run after r15-touch.py using Blender in background mode."""
import bpy
from mathutils import Vector
for ext in ['glb','fbx']:
    bpy.ops.wm.read_factory_settings(use_empty=True)
    path='/tmp/Harbor37.'+ext
    if ext=='glb':
        bpy.ops.import_scene.gltf(filepath=path)
    else:
        bpy.ops.import_scene.fbx(filepath=path,anim_offset=0)
    scene=bpy.context.scene
    print(ext,[(o.name,o.type) for o in scene.objects if o.type=='ARMATURE' or o.name.startswith('LeftHand')])
    rigs=[o for o in scene.objects if o.type=='ARMATURE']
    print('actions',list(bpy.data.actions.keys()),len(rigs[0].data.bones))
    assert len(rigs)==1 and len(rigs[0].data.bones)==17
    body=[m for m in scene.objects if m.name.endswith('_Geo')]
    assert len(body)==15
    assert all(m.find_armature()==rigs[0] for m in body)
    assert len([m for m in scene.objects if m.name.endswith('_Att')])==19
    def center(name,t):
        scene.frame_set(round(scene.render.fps*t))
        mesh=scene.objects[name].evaluated_get(bpy.context.evaluated_depsgraph_get())
        return mesh.matrix_world@(sum((v.co for v in mesh.data.vertices),Vector())/len(mesh.data.vertices))
    start=center('LeftHand_Geo',0)
    mid=center('LeftHand_Geo',.5)
    end=center('LeftHand_Geo',1)
    print(ext,tuple(start),tuple(mid),tuple(end))
    assert abs((mid-start).x-.287)<.005 and abs((end-start).x-.4971)<.005
    assert (center('RightHand_Geo',1)-center('RightHand_Geo',0)).length<.001
    assert (center('LeftGrip_Att',1)-end).length<.02
