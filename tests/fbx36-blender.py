"""Run after binary-fbx-touch.py with Blender --python-exit-code 1."""
import bpy, math, sys
from mathutils import Vector
bpy.ops.wm.read_factory_settings(use_empty=True)
bpy.ops.import_scene.fbx(filepath=sys.argv[-1],use_image_search=False,anim_offset=0)
scene=bpy.context.scene
print([(o.name,o.type) for o in scene.objects])
rig=next(o for o in scene.objects if o.type=='ARMATURE')
mesh=next(o for o in scene.objects if o.type=='MESH' and o.vertex_groups)
print('Rig',list(rig.data.bones.keys()),'actions',list(bpy.data.actions.keys()))
print('materials',list(bpy.data.materials.keys()),'images',[(i.name,list(i.size)) for i in bpy.data.images])
assert len(rig.data.bones)==2 and len(mesh.vertex_groups)==2
assert any('Bend' in a.name for a in bpy.data.actions)
assert mesh.data.uv_layers and mesh.data.materials[0].name=='Enamel'
image=next(n.image for n in mesh.data.materials[0].node_tree.nodes if n.type=='TEX_IMAGE')
assert tuple(image.size)==(4,4) and image.pixels[0]>.95 and image.pixels[1]<.05
for t in (0,.5,1):
    scene.frame_set(round(scene.render.fps*t))
    obj=mesh.evaluated_get(bpy.context.evaluated_depsgraph_get())
    point=obj.matrix_world@obj.data.vertices[2].co
    print(t,tuple(point))
    expected=Vector((-math.sin(t*math.pi/2),0,1+math.cos(t*math.pi/2)))
    assert (point-expected).length<.002
