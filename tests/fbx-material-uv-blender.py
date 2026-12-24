"""Independent Blender verification of all four UV channels and scalar materials."""
import bpy,sys
from mathutils import Vector
bpy.ops.wm.read_factory_settings(use_empty=True)
bpy.ops.import_scene.fbx(filepath=sys.argv[-1],use_image_search=False,anim_offset=0)
m=bpy.context.scene.objects['Quad']
expected={'UV':[(0,0),(1,0),(1,1),(0,1)],'UV1':[(.2,.2),(.6,.2),(.6,.7),(.2,.7)],'UV2':[(-.1,0),(1.1,0),(1.1,1),(-.1,1)],'UV3':[(.1,.15),(.9,.15),(.9,.85),(.1,.85)]}
assert [uv.name for uv in m.data.uv_layers]==list(expected)
assert len(m.data.vertices)==4 and len(m.data.polygons)==2
max_uv=0
for layer in m.data.uv_layers:
    for loop,entry in zip(m.data.loops,layer.uv):
        # The independent fixture's corner UVs are indexed by original position.
        x,y,z=m.data.vertices[loop.vertex_index].co
        if x<1 and y<1:index=0
        elif x>=1 and y<1:index=1
        elif x>=1 and y>=1:index=2
        else:index=3
        max_uv=max(max_uv,(entry.vector-Vector(expected[layer.name][index])).length)
assert max_uv<1e-6,max_uv
mat=m.data.materials[0];node=next(n for n in mat.node_tree.nodes if n.type=='BSDF_PRINCIPLED')
error=max(abs(node.inputs[name].default_value-v) for name,v in [('Metallic',.74),('Roughness',.31),('Alpha',.55)])
base=node.inputs['Base Color'].default_value
error=max(error,max(abs(a-b) for a,b in zip(base,[.1,.35,.65,1])))
assert error<1e-6,error
print('PASS four exact UV layers on two triangles; max UV error',max_uv,'max PBR scalar error',error)
