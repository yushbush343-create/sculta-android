"""Verify the FBX produced by the continuous-body character pipeline with Blender."""
import bpy, sys
args = sys.argv[sys.argv.index('--') + 1:]
path = args[0]
bone_count = int(args[1]) if len(args)>1 else 17
clip_name = args[2] if len(args)>2 else 'wave'
bpy.ops.wm.read_factory_settings(use_empty=True)
bpy.ops.import_scene.fbx(filepath=path, use_image_search=False, anim_offset=0)
scene=bpy.context.scene
rig=next(o for o in scene.objects if o.type=='ARMATURE')
mesh=max((o for o in scene.objects if o.type=='MESH' and o.vertex_groups),key=lambda o:len(o.data.vertices))
assert len(rig.data.bones)==bone_count and len(mesh.vertex_groups)==bone_count
assert any(m.type=='ARMATURE' and m.object==rig for m in mesh.modifiers)
assert rig.animation_data and rig.animation_data.action and clip_name in rig.animation_data.action.name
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
print(f'PASS Blender: exact editor FBX, {bone_count} bones, and deformed evaluated vertices')
