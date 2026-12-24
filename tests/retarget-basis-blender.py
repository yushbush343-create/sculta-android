"""Independent Blender checks native FBX baked cross-axis retarget and normalized skin."""
import bpy,sys
from mathutils import Vector
bpy.ops.wm.read_factory_settings(use_empty=True)
bpy.ops.import_scene.fbx(filepath=sys.argv[-1],use_image_search=False,anim_offset=0)
s=bpy.context.scene
rig=next(o for o in s.objects if o.type=='ARMATURE')
mesh=next(o for o in s.objects if o.type=='MESH' and o.vertex_groups)
assert len(rig.data.bones)==2 and len(mesh.vertex_groups)==2
assert any('BasisRetarget' in a.name for a in bpy.data.actions)
assert len(mesh.data.vertices)==3 and all(abs(sum(g.weight for g in v.groups)-1)<1e-6 for v in mesh.data.vertices)
worst=0
for t in [0,.25,.5,.75,1]:
    s.frame_set(round(s.render.fps*t));actual=(s.frame_current/s.render.fps)
    posed=mesh.evaluated_get(bpy.context.evaluated_depsgraph_get());v=posed.matrix_world@posed.data.vertices[2].co
    # Source delta (.5,1,2); correction -90deg X -> (.5,2,-1), scale 2 -> (1,4,-2).
    # Source target's rest head is (0,2,0) in Y-up; Blender maps (x,y,z)->(x,-z,y).
    want=Vector((actual,2*actual,2+4*actual));worst=max(worst,(v-want).length)
assert worst<1e-5,worst
print('PASS cross-axis retarget baked FBX normalized skin and animated target vertex; max error',worst)
