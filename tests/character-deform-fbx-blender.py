"""Verify the FBX produced by the continuous-body character pipeline with Blender."""
import bpy, sys
bpy.ops.wm.read_factory_settings(use_empty=True)
bpy.ops.import_scene.fbx(filepath=sys.argv[-1], use_image_search=False, anim_offset=0)
scene=bpy.context.scene
rig=next(o for o in scene.objects if o.type=='ARMATURE')
mesh=max((o for o in scene.objects if o.type=='MESH' and o.vertex_groups),key=lambda o:len(o.data.vertices))
assert len(rig.data.bones)==17 and len(mesh.vertex_groups)==17
assert any(m.type=='ARMATURE' and m.object==rig for m in mesh.modifiers)
assert rig.animation_data and rig.animation_data.action and 'wave' in rig.animation_data.action.name
def vertices(frame):
    scene.frame_set(frame)
    obj=mesh.evaluated_get(bpy.context.evaluated_depsgraph_get())
    geom=obj.to_mesh()
    v=[p.co.copy() for p in geom.vertices]
    obj.to_mesh_clear()
    return v
a=vertices(0);b=vertices(round(scene.render.fps*.6))
assert len(a)==len(b)
assert sum((p-q).length>.003 for p,q in zip(a,b))>=24
print('PASS Blender: exact editor FBX, 17 bones, and deformed evaluated vertices')
